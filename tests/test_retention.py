"""Keeping the audio, the purge with its notice, deleting by hand (step 9, ADR 0029)."""

from __future__ import annotations

import json
import sqlite3
import threading
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from coulisses_app import corrections, jobs, retention, sessions, versions
from coulisses_app.api import create_app
from coulisses_app.paths import DataDir
from coulisses_app.processing import Processor
from coulisses_app.spaces import SpaceError
from coulisses_app.storage import db
from coulisses_app.storage.db import connect

from .conftest import FAKE_CHAIN, local_client
from .test_versions import claim, processed

NOW = datetime(2026, 10, 7, 12, 0, tzinfo=UTC)


def entered(data: DataDir, session_id: str, days_ago: float) -> None:
    """As if the session had entered the application that long ago."""
    when = (NOW - timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn = connect(data)
    try:
        with conn:
            conn.execute("UPDATE session SET created_at = ? WHERE id = ?", (when, session_id))
    finally:
        conn.close()


def log_rows(data: DataDir) -> list[sqlite3.Row]:
    conn = connect(data)
    try:
        return conn.execute("SELECT * FROM deletion_log ORDER BY id").fetchall()
    finally:
        conn.close()


def sources(data: DataDir, session_id: str) -> list[Path]:
    return sorted(data.sources_dir(session_id).iterdir())


# -- removing the audio ----------------------------------------------------------------------


def test_removing_the_audio_keeps_the_text_and_says_it(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    corrections.add(data, session_id, {"kind": "assign_speaker", "speaker": "S1", "name": "Marie"})
    size = sum(p.stat().st_size for p in sources(data, session_id))

    retention.remove_audio(data, session_id, "audio_deletion")

    assert sources(data, session_id) == []
    view = corrections.build_view(data, session_id)
    assert view is not None and view.speakers[0].name == "Marie"  # the text stays
    status = retention.audio_status(data, session_id)
    assert (status.state, status.removed_reason) == ("removed", "audio_deletion")
    [row] = log_rows(data)
    detail = json.loads(row["detail"])
    assert (row["kind"], detail["bytes"], detail["problems"]) == ("audio_deletion", size, [])
    # Corrections still work; the transcription and the voices cannot be redone.
    corrections.add(data, session_id, {"kind": "edit_text", "turn": 0, "text": "bonjour Kathy"})
    with pytest.raises(SpaceError, match="supprimé"):
        versions.request_rerun(data, session_id, "transcribe", attendees=None, profile="essai")
    assert versions.list_versions(data, session_id).rerun.possible is False
    with pytest.raises(retention.DeletionError, match="déjà supprimé"):
        retention.remove_audio(data, session_id, "audio_deletion")

    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    assert client.get(f"/api/seances/{session_id}/audio").status_code == 404
    detail = client.get(f"/api/seances/{session_id}").json()
    assert detail["session"]["audio"]["state"] == "removed"
    assert detail["heard_version"] is None  # nothing to play any more


def test_nothing_is_removed_while_recording_or_processing(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    versions.request_rerun(data, session_id, "transcribe", attendees=None, profile="essai")
    job = claim(data)  # now running
    with pytest.raises(retention.DeletionError, match="en cours"):
        retention.remove_audio(data, session_id, "audio_deletion")
    with pytest.raises(retention.DeletionError, match="en cours"):
        retention.delete_session(data, session_id)
    Processor(data, FAKE_CHAIN).run_job(job)
    assert sources(data, session_id)
    conn = connect(data)
    try:
        with conn:
            conn.execute(
                "UPDATE audio_source SET capture_state = 'recording' WHERE session_id = ?",
                (session_id,),
            )
    finally:
        conn.close()
    with pytest.raises(retention.DeletionError, match="enregistrée"):
        retention.delete_session(data, session_id)


# -- deleting a session ----------------------------------------------------------------------


def test_deleting_a_session_removes_everything_backups_included(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    corrections.add(data, session_id, {"kind": "assign_speaker", "speaker": "S1", "name": "Marie"})
    data.backups.mkdir(parents=True, exist_ok=True)
    backup = data.backups / "coulisses-avant-0008-test.db"
    source = connect(data)
    try:
        copy = sqlite3.connect(backup)
        source.backup(copy)
        copy.close()
    finally:
        source.close()

    assert retention.delete_session(data, session_id) == []

    assert not data.session_dir(session_id).exists()
    conn = connect(data)
    try:
        for table in ("session", "edit", "run", "job", "audio_source"):
            count = conn.execute(
                f"SELECT COUNT(*) FROM {table} WHERE {'id' if table == 'session' else 'session_id'} = ?",  # noqa: E501
                (session_id,),
            ).fetchone()[0]
            assert count == 0, table
    finally:
        conn.close()
    copy = sqlite3.connect(backup)
    try:
        assert copy.execute("SELECT COUNT(*) FROM session").fetchone()[0] == 0
        assert copy.execute("SELECT COUNT(*) FROM edit").fetchone()[0] == 0
    finally:
        copy.close()
    assert b"Marie" not in backup.read_bytes()  # compacted: nothing left in free pages
    [row] = log_rows(data)
    assert (row["kind"], row["session_id"], row["session_title"]) == (
        "session_deletion",
        session_id,
        None,
    )
    assert json.loads(row["detail"])["bytes"] > 0


def test_a_session_never_processed_can_be_deleted(data: DataDir, recording: Path) -> None:
    with recording.open("rb") as f:
        session_id = sessions.import_recording(
            data, f, recording.name, unnamed_attendees=1, recorded_at=None, profile="essai"
        )
    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    deleted = client.delete(f"/api/seances/{session_id}")
    assert (deleted.status_code, deleted.json()) == (200, {"problems": []})
    assert sessions.get_session(data, session_id) is None
    conn = connect(data)
    try:
        assert conn.execute("SELECT COUNT(*) FROM job").fetchone()[0] == 0
    finally:
        conn.close()
    assert client.delete(f"/api/seances/{session_id}").status_code == 404


# -- the purge ---------------------------------------------------------------------------


def test_the_purge_is_announced_first_and_happens_after_the_notice(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=200)  # long overdue: still announced before anything

    first = retention.check(data, NOW)
    assert [a.session_id for a in first.announced] == [session_id]
    assert first.purged == []
    assert first.announced[0].purge_on == "2026-10-14T12:00:00Z"
    assert retention.audio_status(data, session_id, NOW).state == "announced"
    assert [a.session_id for a in retention.coming(data, NOW)] == [session_id]

    again = retention.check(data, NOW + timedelta(days=6, hours=23))
    # The second reminder (3 days before, ADR 0083), not due yet.
    assert ([a.session_id for a in again.announced], again.purged) == ([session_id], [])
    assert retention.check(data, NOW + timedelta(days=6, hours=23, minutes=30)).announced == []
    assert sources(data, session_id)

    due = retention.check(data, NOW + timedelta(days=7))
    assert due.purged == [session_id]
    assert sources(data, session_id) == []
    status = retention.audio_status(data, session_id)
    assert (status.state, status.removed_reason) == ("removed", "purge")
    assert [r["kind"] for r in log_rows(data)] == ["purge"]


def test_a_recent_session_is_scheduled_not_announced(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=10)
    assert retention.check(data, NOW).announced == []
    status = retention.audio_status(data, session_id, NOW)
    assert (status.state, status.purge_on) == ("scheduled", "2026-12-26T12:00:00Z")  # +80 days


def test_kept_or_extended_audio_is_not_purged(data: DataDir, recording: Path) -> None:
    kept = processed(data, recording)
    extended = processed(data, recording)
    for session_id in (kept, extended):
        entered(data, session_id, days_ago=200)
    assert len(retention.check(data, NOW).announced) == 2

    retention.keep_audio(data, kept, True)
    retention.extend(data, extended, NOW)
    later = retention.check(data, NOW + timedelta(days=30))
    assert later.purged == [] and later.announced == []
    assert retention.audio_status(data, kept).state == "kept"
    assert retention.audio_status(data, extended, NOW).purge_on == "2027-01-05T12:00:00Z"

    retention.keep_audio(data, kept, False)  # announced again before anything happens
    assert [a.session_id for a in retention.check(data, NOW + timedelta(days=31)).announced] == [
        kept
    ]


def test_a_session_whose_processing_did_not_succeed_is_never_purged(
    data: DataDir, recording: Path
) -> None:
    with recording.open("rb") as f:
        session_id = sessions.import_recording(
            data, f, recording.name, unnamed_attendees=1, recorded_at=None, profile="essai"
        )
    entered(data, session_id, days_ago=400)
    result = retention.check(data, NOW + timedelta(days=30))
    assert (result.announced, result.purged) == ([], [])
    assert retention.audio_status(data, session_id).state == "never_processed"


def test_a_shorter_delay_is_announced_again_from_now(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=85)
    assert retention.check(data, NOW).announced  # within 7 days of the 90
    conn = connect(data)
    try:
        retention.set_settings(conn, 30, 3)
        with pytest.raises(SpaceError):
            retention.set_settings(conn, 30, 40)
        with pytest.raises(SpaceError):
            retention.set_settings(conn, 0, 1)
    finally:
        conn.close()
    renewed = retention.check(data, NOW + timedelta(hours=1))
    assert [a.purge_on for a in renewed.announced] == ["2026-10-10T13:00:00Z"]
    assert retention.check(data, NOW + timedelta(days=2)).purged == []


def test_a_purge_is_shown_once_when_announced_then_once_when_reminded(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=85)
    assert retention.purge_alert(data) is None
    retention.check(data, NOW)
    found = retention.purge_alert(data)
    assert found is not None and found == retention.purge_alert(data)  # nobody showed it: it stays
    assert found.text.startswith("L'audio d'une séance sera supprimé le 14 octobre.")
    retention.purge_alert_shown(data, found.key, NOW)
    retention.check(data, NOW + timedelta(hours=1))
    assert retention.purge_alert(data) is None

    later = NOW + timedelta(days=5)
    retention.check(data, later)
    reminder = retention.purge_alert(data)
    assert reminder is not None and reminder.key != found.key
    retention.purge_alert_shown(data, reminder.key, later)
    retention.purge_alert_shown(data, found.key, later)  # a late answer brings nothing back
    assert retention.purge_alert(data) is None


def test_one_notice_for_all_that_was_not_shown(data: DataDir, recording: Path) -> None:
    first, second = processed(data, recording), processed(data, recording)
    entered(data, first, days_ago=85)
    retention.check(data, NOW)
    before = retention.purge_alert(data)
    assert before is not None
    entered(data, second, days_ago=85)
    later = NOW + timedelta(hours=1)
    retention.check(data, later)
    both = retention.purge_alert(data)
    assert both is not None and "2 séances" in both.text
    retention.purge_alert_shown(data, before.key, later)  # the first one only was shown
    left = retention.purge_alert(data)
    assert left is not None and "une séance" in left.text
    retention.keep_audio(data, second, True)  # nothing to say any more
    assert retention.purge_alert(data) is None


def test_two_checks_within_one_second_are_two_alerts(data: DataDir, recording: Path) -> None:
    """Two quick clicks on the delay, the first alert read between them."""
    first, second = processed(data, recording), processed(data, recording)
    entered(data, first, days_ago=85)
    entered(data, second, days_ago=50)

    def choose(days: int, now: datetime) -> None:
        conn = connect(data)
        try:
            retention.set_settings(conn, days, 7)
        finally:
            conn.close()
        retention.check(data, now)

    choose(90, NOW)
    read = retention.purge_alert(data)
    choose(30, NOW + timedelta(milliseconds=300))
    assert read is not None
    retention.purge_alert_shown(data, read.key, NOW + timedelta(seconds=1))
    left = retention.purge_alert(data)
    assert left is not None and "2 séances" in left.text


def test_the_app_reads_the_notice_and_says_it_was_shown(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=200)
    retention.Watcher(data).run_once()

    def service() -> TestClient:
        return local_client(
            create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
        )

    client = service()
    route = "/api/conservation/avis"
    alert = client.get(route).json()["alert"]
    assert set(alert) == {"key", "title", "text"}
    for wrong in ("", "n'importe quoi", "2999-01-01T00:00:00Z"):
        assert client.post(f"{route}/montre", json={"key": wrong}).status_code == 422
    assert client.get(route).json()["alert"] == alert
    for _ in range(2):
        assert client.post(f"{route}/montre", json={"key": alert["key"]}).status_code == 204
    assert service().get(route).json() == {"alert": None}  # even started again
    assert [c.session_id for c in retention.coming(data)] == [session_id]  # the banner stays


def test_the_service_keeps_extends_removes_and_lists(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    kept = client.put(f"/api/seances/{session_id}/garder-audio", json={"keep": True})
    assert kept.json()["audio"]["state"] == "kept"
    assert client.post(f"/api/seances/{session_id}/prolonger").status_code == 200
    removed = client.post(f"/api/seances/{session_id}/supprimer-audio").json()
    assert (removed["session"]["audio"]["state"], removed["problems"]) == ("removed", [])
    info = client.get("/api/conservation").json()
    assert info["settings"] == {"retention_days": 90, "notice_days": 7, "reminder_days": [7, 3]}
    assert [e["kind"] for e in info["journal"]] == ["audio_deletion"]
    changed = client.put("/api/conservation", json={"retention_days": 60, "notice_days": 5})
    assert changed.json()["settings"] == {
        "retention_days": 60,
        "notice_days": 5,
        "reminder_days": [5, 3],
    }
    refused = client.put("/api/conservation", json={"retention_days": 5, "notice_days": 9})
    assert refused.status_code == 422
    too_long = client.put("/api/conservation", json={"retention_days": 120, "notice_days": 7})
    assert too_long.status_code == 422
    assert "90 jours au plus" in too_long.json()["detail"]


def _before_0012(tmp_path: Path, name: str, retention_days: int, notice_days: int) -> DataDir:
    """A database migrated up to 0011, with these settings and an announced purge."""
    shipped = db.migrations()
    older = DataDir(tmp_path / name)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(db, "migrations", lambda: [m for m in shipped if m[0] <= 11])
        db.migrate(older)
    conn = db.connect(older)
    with conn:
        conn.executemany(
            "INSERT INTO app_setting (key, value) VALUES (?, ?)",
            [
                (retention.RETENTION_KEY, str(retention_days)),
                (retention.NOTICE_KEY, str(notice_days)),
            ],
        )
        conn.execute(
            "INSERT INTO session (id, space_id, recorded_at, created_at, reference_source_id,"
            " purge_announced_at) VALUES ('s', 1, 'x', 'x', 'ref', '2026-10-01T00:00:00Z')"
        )
        conn.execute(
            "INSERT INTO session (id, space_id, recorded_at, created_at, reference_source_id,"
            " purge_announced_at) VALUES ('t', 1, 'x', 'x', 'ref', '2026-10-02T00:00:00Z')"
        )
    conn.close()
    return older


def test_a_delay_above_90_days_comes_down_to_90_and_is_announced_again(
    tmp_path: Path,
) -> None:
    """The user's choice (ADR 0083): a delay set before above 90 days comes down to 90."""
    cases = (
        (_before_0012(tmp_path, "longue", 365, 120), (90, 90), None),  # announced again
        (_before_0012(tmp_path, "un-an", 365, 7), (90, 7), None),  # its notice kept
        (_before_0012(tmp_path, "courte", 60, 7), (60, 7), "2026-10-01T00:00:00Z"),  # as was
    )
    for data, settings, announced in cases:
        assert len(db.migrate(data)) == 1
        conn = db.connect(data)
        try:
            got = retention.get_settings(conn)
            assert (got.retention_days, got.notice_days) == settings
            row = conn.execute(
                "SELECT purge_announced_at, purge_reminded_at FROM session WHERE id = 's'"
            ).fetchone()
            assert (row[0], row[1]) == (announced, None)
            # The other session, announced too: the same, never only one of them.
            other = conn.execute("SELECT purge_announced_at FROM session WHERE id = 't'")
            assert (other.fetchone()[0] is None) == (announced is None)
        finally:
            conn.close()


def test_no_delay_goes_above_90_days(data: DataDir) -> None:
    conn = connect(data)
    try:
        with pytest.raises(SpaceError, match="90 jours au plus"):
            retention.set_settings(conn, 120, 7)
        retention.set_settings(conn, 90, 7)
    finally:
        conn.close()


def test_a_waiting_rerun_holds_the_purge_and_the_deletion_of_the_audio(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=200)
    retention.check(data, NOW)
    versions.request_rerun(data, session_id, "transcribe", attendees=None, profile="essai")
    later = retention.check(data, NOW + timedelta(days=8))
    assert later.purged == []
    assert later.problems and "attend son tour" in later.problems[0]
    assert "Structure" not in later.problems[0] and session_id not in later.problems[0]
    with pytest.raises(retention.DeletionError, match="attend son tour"):
        retention.remove_audio(data, session_id, "audio_deletion")
    assert sources(data, session_id)


def test_a_purge_kept_at_the_last_moment_does_not_happen(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=200)
    retention.check(data, NOW)
    retention.keep_audio(data, session_id, True)  # between the choice and the removal
    with pytest.raises(retention.NotDueError):
        retention.remove_audio(data, session_id, "purge", NOW + timedelta(days=8))
    assert sources(data, session_id)
    assert log_rows(data) == []


def test_files_that_will_not_go_are_said_and_logged(
    data: DataDir, recording: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    session_id = processed(data, recording)

    def refuse(self: Path, missing_ok: bool = False) -> None:
        raise PermissionError(13, "Permission refusée")

    monkeypatch.setattr(Path, "unlink", refuse)
    left = retention.remove_audio(data, session_id, "audio_deletion")
    monkeypatch.undo()
    assert left == ["un fichier audio n'a pas pu être effacé (Permission refusée)"]
    # Gone from Coulisses (nothing will use it again), the leftover said in the journal.
    assert retention.audio_status(data, session_id).state == "removed"
    [entry] = retention.journal(data)
    assert entry.problems == left


def test_a_session_deleted_from_coulisses_says_what_stayed_on_the_disk(
    data: DataDir, recording: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    session_id = processed(data, recording)

    def refuse(path: Path) -> None:
        raise PermissionError(13, "Permission refusée")

    monkeypatch.setattr("coulisses_app.retention.shutil.rmtree", refuse)
    problems = retention.delete_session(data, session_id)
    assert problems == ["le dossier de la séance : Permission refusée"]
    assert sessions.get_session(data, session_id) is None
    [entry] = retention.journal(data)
    assert entry.problems == problems


def test_nothing_is_processed_again_once_the_audio_is_gone(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    retention.remove_audio(data, session_id, "audio_deletion")
    conn = connect(data)
    try:
        with conn:
            jobs.enqueue_chain(conn, session_id, profile="essai", attendees=1)
    finally:
        conn.close()
    result = Processor(data, FAKE_CHAIN).run_job(claim(data))
    assert result.error is not None and "supprimé" in result.error
    with pytest.raises(SpaceError):
        sessions.start_processing(data, session_id, profile="essai")


def test_the_watcher_outlives_a_failed_check(
    data: DataDir, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_: object) -> None:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr("coulisses_app.retention.check", broken)
    watcher = retention.Watcher(data, every_s=0.05)
    watcher.start()
    try:
        deadline = datetime.now(UTC) + timedelta(seconds=5)
        while not watcher.problems and datetime.now(UTC) < deadline:
            threading.Event().wait(0.05)
    finally:
        watcher.stop()
    assert watcher.problems and "a échoué" in watcher.problems[0]


def test_a_failed_processing_is_not_offered_again_once_the_audio_is_gone(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording, attendees=1)
    versions.request_rerun(data, session_id, "diarize", attendees=3, profile="essai")
    from .test_processing import REFUSED_DIARIZATION

    assert Processor(data, REFUSED_DIARIZATION).run_job(claim(data)).error is not None
    retention.remove_audio(data, session_id, "audio_deletion")
    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    refused = client.post(f"/api/seances/{session_id}/reprendre")
    assert refused.status_code == 409
    assert refused.json()["detail"] == versions.AUDIO_GONE


# -- the copies of the database (ADR 0052) ---------------------------------------------------


def copy_of_the_base(data: DataDir, before: int, stamp: str, size: int = 10) -> Path:
    """A copy as the migrations name it; its content is never read by the pruning."""
    data.backups.mkdir(parents=True, exist_ok=True)
    path = data.backups / f"coulisses-avant-{before:04d}-{stamp}.db"
    path.write_bytes(b"x" * size)
    return path


def test_only_the_three_latest_copies_of_the_base_are_kept(data: DataDir) -> None:
    older = [copy_of_the_base(data, 5 + i, f"2026100{i + 1}T090000", size=10 + i) for i in range(5)]
    made = copy_of_the_base(data, 10, "20261020T090000")

    assert retention.prune_backups(data, made) == []

    assert set(data.backups.iterdir()) == {older[3], older[4], made}
    (row,) = log_rows(data)
    assert (row["kind"], row["session_id"], row["session_title"]) == ("backup_pruning", None, None)
    detail = json.loads(row["detail"])
    assert [f["path"] for f in detail["files"]] == [
        f"sauvegardes/{p.name}" for p in (older[2], older[1], older[0])
    ]
    assert detail["bytes"] == 10 + 11 + 12 and detail["problems"] == []
    (entry,) = retention.journal(data)
    assert (entry.kind, entry.session_id, entry.files, entry.bytes) == (
        "backup_pruning",
        None,
        3,
        33,
    )


def test_three_copies_or_fewer_are_all_kept_and_nothing_is_logged(data: DataDir) -> None:
    copy_of_the_base(data, 8, "20261001T090000")
    copy_of_the_base(data, 9, "20261002T090000")
    made = copy_of_the_base(data, 10, "20261020T090000")

    assert retention.prune_backups(data, made) == []

    assert len(list(data.backups.iterdir())) == 3
    assert log_rows(data) == []


def test_the_copy_just_made_is_kept_even_if_the_clock_went_back(data: DataDir) -> None:
    later = [copy_of_the_base(data, 7 + i, f"2026101{i}T090000") for i in range(3)]
    made = copy_of_the_base(data, 10, "20260101T090000")

    assert retention.prune_backups(data, made) == []

    assert set(data.backups.iterdir()) == {later[1], later[2], made}


def test_files_the_migrations_did_not_make_are_never_touched(data: DataDir) -> None:
    for i in range(4):
        copy_of_the_base(data, 6 + i, f"2026100{i + 1}T090000")
    made = copy_of_the_base(data, 10, "20261020T090000")
    mine = data.backups / "coulisses-avant-0008-test.db"
    mine.write_bytes(b"a moi")
    notes = data.backups / "notes.txt"
    notes.write_text("à garder")

    retention.prune_backups(data, made)

    assert mine.exists() and notes.exists()
    assert len(list(data.backups.glob("coulisses-avant-*T*.db"))) == 3


def test_a_journal_left_beside_an_old_copy_goes_with_it(data: DataDir) -> None:
    oldest = copy_of_the_base(data, 6, "20261001T090000")
    beside = oldest.with_name(oldest.name + "-journal")
    beside.write_bytes(b"j" * 4)
    for i in range(2):
        copy_of_the_base(data, 7 + i, f"2026100{i + 2}T090000")
    made = copy_of_the_base(data, 10, "20261020T090000")

    assert retention.prune_backups(data, made) == []

    assert not oldest.exists() and not beside.exists()
    (entry,) = retention.journal(data)
    assert (entry.files, entry.bytes) == (2, 14)


def test_a_copy_that_will_not_go_is_said_and_logged_and_the_others_go(
    data: DataDir, monkeypatch: pytest.MonkeyPatch
) -> None:
    stuck = copy_of_the_base(data, 5, "20261001T090000")
    other = copy_of_the_base(data, 6, "20261002T090000")
    for i in range(2):
        copy_of_the_base(data, 7 + i, f"2026100{i + 3}T090000")
    made = copy_of_the_base(data, 10, "20261020T090000")
    unlink = Path.unlink

    def refuse(self: Path, missing_ok: bool = False) -> None:
        if self == stuck:
            raise PermissionError(1, "Operation not permitted")
        unlink(self, missing_ok)

    monkeypatch.setattr(Path, "unlink", refuse)

    problems = retention.prune_backups(data, made)

    assert problems == [
        "impossible d'effacer la copie de la base du 1 octobre 2026 (Operation not permitted)"
    ]
    assert stuck.exists() and not other.exists()
    (entry,) = retention.journal(data)
    assert entry.problems == problems


def test_no_copy_is_deleted_when_the_journal_cannot_say_it(
    data: DataDir, monkeypatch: pytest.MonkeyPatch
) -> None:
    for i in range(4):
        copy_of_the_base(data, 6 + i, f"2026100{i + 1}T090000")
    made = copy_of_the_base(data, 10, "20261020T090000")

    def broken(*_: object) -> int:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(retention, "_log", broken)

    problems = retention.prune_backups(data, made)

    assert len(problems) == 1 and "gardées" in problems[0]
    assert len(list(data.backups.iterdir())) == 5


def test_a_migration_keeps_three_copies_and_journals_the_others(
    data: DataDir, monkeypatch: pytest.MonkeyPatch
) -> None:
    from coulisses_app.storage import db

    for i in range(4):
        copy_of_the_base(data, 6 + i, f"2026100{i + 1}T090000")
    shipped = db.migrations()
    extra = (len(shipped) + 1, "9999_essai.sql", "CREATE TABLE essai (id INTEGER PRIMARY KEY);")
    monkeypatch.setattr(db, "migrations", lambda: [*shipped, extra])
    (made,) = db.migrate(data)

    assert retention.prune_backups(data, made) == []

    assert made.exists() and len(list(data.backups.iterdir())) == 3
    assert [e.kind for e in retention.journal(data)] == ["backup_pruning"]


def test_a_copy_whose_journal_cannot_be_read_is_kept_whole(
    data: DataDir, monkeypatch: pytest.MonkeyPatch
) -> None:
    oldest = copy_of_the_base(data, 6, "20261001T090000")
    beside = oldest.with_name(oldest.name + "-journal")
    beside.write_bytes(b"j")
    second = copy_of_the_base(data, 7, "20261002T090000")
    for i in range(2):
        copy_of_the_base(data, 8 + i, f"2026100{i + 3}T090000")
    made = copy_of_the_base(data, 10, "20261020T090000")
    stat = Path.stat

    def refuse(self: Path, *, follow_symlinks: bool = True) -> object:
        if self == beside:
            raise PermissionError(1, "Operation not permitted")
        return stat(self, follow_symlinks=follow_symlinks)

    monkeypatch.setattr(Path, "stat", refuse)

    problems = retention.prune_backups(data, made)
    monkeypatch.undo()

    assert problems == [
        "impossible de lire le journal de la copie de la base du 1 octobre 2026"
        " (Operation not permitted)"
    ]
    assert oldest.exists() and beside.exists() and not second.exists()


def test_the_copies_are_listed_by_their_day_not_their_name(data: DataDir) -> None:
    brought = data.backups / "coulisses-avant-rapatriement-20261005T090000-000001.db"
    later = copy_of_the_base(data, 9, "20261010T090000")
    earlier = copy_of_the_base(data, 7, "20261001T090000")
    brought.write_bytes(b"r")

    assert [b.name for b in retention.backups(data)] == [earlier.name, brought.name, later.name]


def test_the_copy_kept_by_a_repatriation_is_never_pruned(data: DataDir) -> None:
    brought = data.backups / "coulisses-avant-rapatriement-20260101T090000-000001.db"
    data.backups.mkdir(parents=True, exist_ok=True)
    brought.write_bytes(b"r")
    for i in range(3):
        copy_of_the_base(data, 7 + i, f"2026100{i + 1}T090000")
    made = copy_of_the_base(data, 10, "20261020T090000")

    assert retention.prune_backups(data, made) == []

    assert brought.exists()
    assert len(list(data.backups.glob("coulisses-avant-0*.db"))) == 3


def test_a_purge_is_reminded_once_three_days_before(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=85)  # due in 5 days; announced now, purged in 7
    first = retention.check(data, NOW).announced
    assert [a.purge_on for a in first] == ["2026-10-14T12:00:00Z"]
    assert retention.check(data, NOW + timedelta(days=3)).announced == []  # 4 days left
    second = retention.check(data, NOW + timedelta(days=4, hours=1))
    assert [(a.session_id, a.purge_on) for a in second.announced] == [
        (session_id, "2026-10-14T12:00:00Z")
    ]
    # Given once: a later check (or one after a restart) says nothing more.
    assert retention.check(data, NOW + timedelta(days=5)).announced == []
    assert retention.check(data, NOW + timedelta(days=7)).purged == [session_id]


def test_a_notice_of_three_days_or_less_has_one_reminder(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=85)
    conn = connect(data)
    try:
        retention.set_settings(conn, 90, 3)
        assert retention.get_settings(conn).reminder_days == [3]
    finally:
        conn.close()
    assert retention.check(data, NOW + timedelta(days=2)).announced  # 3 days before
    assert retention.check(data, NOW + timedelta(days=4)).announced == []
    assert retention.check(data, NOW + timedelta(days=5)).purged == [session_id]


def test_extending_clears_the_second_reminder_too(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=85)
    assert retention.check(data, NOW).announced
    assert retention.check(data, NOW + timedelta(days=4, hours=1)).announced
    retention.extend(data, session_id, NOW + timedelta(days=5))  # kept 90 days from then
    later = NOW + timedelta(days=5 + 90 - 7)
    assert [a.session_id for a in retention.check(data, later).announced] == [session_id]
    assert retention.check(data, later + timedelta(days=3)).announced == []
    reminded = retention.check(data, later + timedelta(days=4, hours=1)).announced
    assert [a.session_id for a in reminded] == [session_id]


def test_a_closed_application_purges_without_the_second_reminder(
    data: DataDir, recording: Path
) -> None:
    """Only the first reminder holds the purge (ADR 0029, kept by 0083)."""
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=85)
    assert retention.check(data, NOW).announced
    late = retention.check(data, NOW + timedelta(days=8))
    assert (late.announced, late.purged) == ([], [session_id])


def test_a_new_delay_gives_both_reminders_again(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    entered(data, session_id, days_ago=85)
    assert retention.check(data, NOW).announced
    assert retention.check(data, NOW + timedelta(days=4, hours=1)).announced
    conn = connect(data)
    try:
        retention.set_settings(conn, 60, 7)
    finally:
        conn.close()
    after = NOW + timedelta(days=5)
    first = retention.check(data, after).announced
    assert [a.purge_on for a in first] == ["2026-10-19T12:00:00Z"]
    assert retention.check(data, after + timedelta(days=3)).announced == []
    second = retention.check(data, after + timedelta(days=4, hours=1)).announced
    assert [a.session_id for a in second] == [session_id]


def test_a_purge_that_fails_keeps_the_announcements_of_its_check(
    data: DataDir, recording: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Audit S1: an unexpected error in one purge never loses the announcements already
    marked by the same check (they would never be notified)."""
    overdue = processed(data, recording)
    entered(data, overdue, days_ago=200)
    assert retention.check(data, NOW).announced  # purged from NOW + 7 days
    coming = processed(data, recording)
    entered(data, coming, days_ago=80)  # due in 3 days at NOW + 7: announced then

    def broken(*_: object, **__: object) -> list[str]:
        raise OSError("disque débranché")

    monkeypatch.setattr(retention, "remove_audio", broken)
    later = retention.check(data, NOW + timedelta(days=7))
    assert [a.session_id for a in later.announced] == [coming]
    assert later.purged == []
    assert len(later.problems) == 1 and "journal du service" in later.problems[0]

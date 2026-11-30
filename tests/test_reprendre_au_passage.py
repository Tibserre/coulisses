"""A correction not carried over to a new version is answered at its passage (ADR 0097):
put back on the line covering it (« oui »), or dismissed (« non »), by the user's decision;
one the new version already says is marked so."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from coulisses_app import versions
from coulisses_app.api import create_app
from coulisses_app.carryover import ALREADY
from coulisses_app.paths import DataDir
from coulisses_app.processing import Processor
from coulisses_app.storage.db import connect

from .conftest import FAKE_CHAIN, local_client
from .test_versions import claim, correct, processed, shown, view


def app_client(data: DataDir) -> TestClient:
    return local_client(create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None))


def rerun(data: DataDir, recording: Path) -> str:
    """Corrected, then transcribed again: the text correction carried over."""
    session_id = processed(data, recording)
    correct(data, session_id)
    versions.request_rerun(data, session_id, "transcribe", attendees=None, profile="essai")
    assert Processor(data, FAKE_CHAIN).run_job(claim(data)).error is None
    return session_id


def as_if_changed(data: DataDir, session_id: str) -> int:
    """The fake engine transcribes alike: made as if the line had been transcribed
    otherwise, the text correction listed instead of carried. Returns its id."""
    conn = connect(data)
    try:
        with conn:
            edit_id, copy = conn.execute(
                "SELECT c.edit_id, c.carried_edit_id FROM edit_carryover c"
                " JOIN edit e ON e.id = c.edit_id WHERE e.kind = 'edit_text'"
            ).fetchone()
            conn.execute(
                "UPDATE edit_carryover SET outcome = 'not_applied', carried_edit_id = NULL,"
                " reason = 'cette réplique a changé dans la nouvelle version' WHERE edit_id = ?",
                (edit_id,),
            )
            conn.execute("DELETE FROM edit WHERE id = ?", (copy,))
    finally:
        conn.close()
    return edit_id


def words(data: DataDir, session_id: str) -> list[str]:
    return [w.text for w in view(data, session_id).turns[0].words]


def test_oui_puts_it_back_on_the_line_covering_its_passage(data: DataDir, recording: Path) -> None:
    session_id = rerun(data, recording)
    edit_id = as_if_changed(data, session_id)
    before = words(data, session_id)
    [waiting] = view(data, session_id).carryover.not_carried  # type: ignore[union-attr]
    assert (waiting.edit_id, waiting.turn, waiting.text) == (edit_id, 0, "bonjour Kathy")
    assert versions.list_versions(data, session_id).versions[0].not_carried == 1

    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    url = f"/api/seances/{session_id}/a-reprendre/{edit_id}/remettre"
    first = shown(data, session_id)["transcribe"]
    assert client.post(url, params={"version": first}).status_code == 409  # another version
    version = shown(data, session_id)["attribute"]
    assert client.post(url, params={"version": version}).status_code == 201

    after = view(data, session_id)
    assert words(data, session_id) == ["bonjour", "Kathy"] != before
    assert after.carryover is not None and after.carryover.not_carried == []
    put = [e for e in after.edits if e.kind == "edit_text"]
    assert len(put) == 1 and not put[0].already  # undone like any other
    assert after.turns[0].edited
    assert versions.list_versions(data, session_id).versions[0].not_carried == 0
    again = client.post(url, params={"version": version})
    assert again.status_code == 422 and "déjà reçu une réponse" in again.json()["detail"]


def test_non_leaves_the_new_text_and_keeps_the_original(data: DataDir, recording: Path) -> None:
    session_id = rerun(data, recording)
    edit_id = as_if_changed(data, session_id)
    before = words(data, session_id)
    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    version = shown(data, session_id)["attribute"]

    answer = client.post(
        f"/api/seances/{session_id}/a-reprendre/{edit_id}/ecarter", params={"version": version}
    )

    assert answer.status_code == 200, answer.text
    assert words(data, session_id) == before
    assert answer.json()["carryover"]["not_carried"] == []
    assert versions.list_versions(data, session_id).versions[0].not_carried == 0
    conn = connect(data)
    try:
        settled = conn.execute(
            "SELECT settled, settled_at FROM edit_carryover WHERE edit_id = ?", (edit_id,)
        ).fetchone()
        kept = conn.execute("SELECT payload FROM edit WHERE id = ?", (edit_id,)).fetchone()
    finally:
        conn.close()
    assert settled["settled"] == "dismissed" and settled["settled_at"]
    assert "bonjour Kathy" in kept["payload"]  # on the version before, untouched


def test_one_the_new_version_already_says_has_nothing_to_undo(
    data: DataDir, recording: Path
) -> None:
    session_id = rerun(data, recording)
    conn = connect(data)
    try:
        with conn:
            conn.execute(
                "UPDATE edit_carryover SET reason = ? WHERE edit_id IN"
                " (SELECT id FROM edit WHERE kind = 'edit_text')",
                (ALREADY,),
            )
    finally:
        conn.close()
    shown_now = view(data, session_id)
    [text] = [e for e in shown_now.edits if e.kind == "edit_text"]
    assert text.already and not shown_now.turns[0].edited


def test_a_carried_correction_keeps_the_date_it_was_made(data: DataDir, recording: Path) -> None:
    rerun(data, recording)
    conn = connect(data)
    try:
        made, carried = conn.execute(
            "SELECT o.created_at, c.created_at FROM edit_carryover x"
            " JOIN edit o ON o.id = x.edit_id JOIN edit c ON c.id = x.carried_edit_id"
            " WHERE o.kind = 'edit_text'"
        ).fetchone()
    finally:
        conn.close()
    assert carried == made


def test_what_cannot_be_answered_is_said(data: DataDir, recording: Path) -> None:
    session_id = rerun(data, recording)
    client = app_client(data)
    version = shown(data, session_id)["attribute"]
    conn = connect(data)
    try:
        carried = conn.execute(
            "SELECT edit_id FROM edit_carryover WHERE outcome = 'applied' LIMIT 1"
        ).fetchone()[0]
    finally:
        conn.close()
    base = f"/api/seances/{session_id}/a-reprendre"
    assert client.post(f"{base}/{carried}/ecarter", params={"version": version}).status_code == 404

    edit_id = as_if_changed(data, session_id)
    conn = connect(data)
    try:
        with conn:  # its line said in no time: nothing covers its passage
            conn.execute(
                "UPDATE edit SET payload = json_set(payload, '$.turn', 999) WHERE id = ?",
                (edit_id,),
            )
    finally:
        conn.close()
    nowhere = client.post(f"{base}/{edit_id}/remettre", params={"version": version})
    assert nowhere.status_code == 422 and "recouvre" in nowhere.json()["detail"]

    assert client.post(f"{base}/{edit_id}/ecarter", params={"version": version}).status_code == 200
    twice = client.post(f"{base}/{edit_id}/ecarter", params={"version": version})
    assert twice.status_code == 422 and "déjà reçu une réponse" in twice.json()["detail"]

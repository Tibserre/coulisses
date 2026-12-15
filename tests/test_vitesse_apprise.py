"""The pace learned on this Mac (spec §7.4): minutes of work per hour of audio, by stage,
from the latest successful runs of the same sort, for the page to estimate the time left."""

from __future__ import annotations

from pathlib import Path

from coulisses.api import read_provenance

from coulisses_app import processing_times, versions
from coulisses_app.api import create_app
from coulisses_app.paths import DataDir
from coulisses_app.processing import Processor
from coulisses_app.storage.db import connect

from .conftest import FAKE_CHAIN, local_client
from .test_versions import claim
from .test_versions import processed as processed_short


def processed(data: DataDir, recording: Path, audio_s: float = 3600) -> str:
    """A session processed, its audio said long enough to teach."""
    session_id = processed_short(data, recording)
    hear(data, session_id, audio_s)
    return session_id


def hear(data: DataDir, session_id: str, audio_s: float) -> None:
    conn = connect(data)
    try:
        with conn:
            conn.execute(
                "UPDATE audio_source SET duration_s = ? WHERE session_id = ?", (audio_s, session_id)
            )
    finally:
        conn.close()


def measured(data: DataDir, session_id: str, **seconds: float) -> None:
    """As if the engine had measured these durations (its provenance, written over)."""
    conn = connect(data)
    try:
        rows = conn.execute(
            "SELECT id, stage FROM run WHERE session_id = ? AND producer = 'engine'",
            (session_id,),
        ).fetchall()
    finally:
        conn.close()
    for row in rows:
        folder = data.run_dir(session_id, row["id"])
        prov = read_provenance(folder)
        assert prov is not None
        changed = prov.model_copy(update={"duration_s": seconds.get(row["stage"], 0.5)})
        (folder / "provenance.json").write_text(changed.model_dump_json(), encoding="utf-8")


def test_learned_from_successful_runs_of_the_same_sort(data: DataDir, recording: Path) -> None:
    assert (
        processing_times.pace(data, rerun=False, profile="essai") == {}
    )  # no history: the page keeps 10
    session_id = processed(data, recording)
    first = processing_times.pace(data, rerun=False, profile="essai")
    assert set(first) == {"transcribe", "align", "diarize", "attribute"}
    assert all(v >= 0 for v in first.values())  # a few ms of work over an hour
    assert processing_times.pace(data, rerun=True, profile="essai") == {}

    versions.request_rerun(data, session_id, "transcribe", attendees=None, profile="essai")
    assert Processor(data, FAKE_CHAIN).run_job(claim(data)).error is None
    hear(data, session_id, 3600)
    assert set(processing_times.pace(data, rerun=True, profile="essai")) == {
        "transcribe",
        "align",
        "attribute",
    }


def test_a_failed_run_teaches_nothing(data: DataDir, recording: Path) -> None:
    processed(data, recording)
    conn = connect(data)
    try:
        with conn:
            conn.execute("UPDATE run SET status = 'failed' WHERE stage = 'diarize'")
    finally:
        conn.close()
    assert "diarize" not in processing_times.pace(data, rerun=False, profile="essai")


def test_minutes_of_work_per_hour_of_audio_as_measured(data: DataDir, recording: Path) -> None:
    session_id = processed(data, recording)
    conn = connect(data)
    try:
        run_id, audio_s = conn.execute(
            "SELECT r.id, a.duration_s FROM run r JOIN audio_source a USING (session_id)"
            " WHERE r.stage = 'transcribe'"
        ).fetchone()
    finally:
        conn.close()
    prov = read_provenance(data.run_dir(session_id, run_id))
    assert prov is not None
    expected = round(prov.duration_s / 60 / (audio_s / 3600), 2)
    assert processing_times.pace(data, rerun=False, profile="essai")["transcribe"] == expected


def test_the_page_gets_the_pace_of_the_sort_of_its_latest_processing(
    data: DataDir, recording: Path
) -> None:
    session_id = processed(data, recording)
    client = local_client(
        create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None)
    )
    assert "diarize" in client.get(f"/api/seances/{session_id}").json()["pace"]
    versions.request_rerun(data, session_id, "transcribe", attendees=None, profile="essai")
    assert Processor(data, FAKE_CHAIN).run_job(claim(data)).error is None
    hear(data, session_id, 3600)
    rerun = client.get(f"/api/seances/{session_id}").json()["pace"]
    assert set(rerun) == {"transcribe", "align", "attribute"}  # the rerun's, not the first's


def test_short_audios_and_another_engine_version_teach_nothing(
    data: DataDir, recording: Path
) -> None:
    """Measured on a Mac: four short clips, then 57 min processed in 8 min. Learned from the
    clips, the page said 57 min."""
    for _ in range(4):
        clip = processed_short(data, recording)
        hear(data, clip, 10)
        measured(data, clip, transcribe=60, align=25, diarize=40)
    older = processed(data, recording)  # the same engine's name, its former models
    measured(data, older, transcribe=1800, align=1700, diarize=1300)
    conn = connect(data)
    try:
        with conn:
            conn.execute("UPDATE run SET engine_version = '1.15.0' WHERE session_id = ?", (older,))
    finally:
        conn.close()
    hour = processed(data, recording, audio_s=3443)
    measured(data, hour, transcribe=210, align=58, diarize=472, attribute=0.3)

    learned = processing_times.pace(data, rerun=False, profile="essai")
    assert learned == {"transcribe": 3.66, "align": 1.01, "diarize": 8.23, "attribute": 0.01}
    # The work of the latest runs over their audio, not a median of ratios.
    other = processed(data, recording, audio_s=1800)
    measured(data, other, transcribe=150, align=40, diarize=200, attribute=0.3)
    learned = processing_times.pace(data, rerun=False, profile="essai")
    assert learned["transcribe"] == round((210 + 150) / 60 / ((3443 + 1800) / 3600), 2)

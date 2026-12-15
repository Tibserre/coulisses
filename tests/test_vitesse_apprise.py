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
from .test_versions import claim, processed


def test_learned_from_successful_runs_of_the_same_sort(data: DataDir, recording: Path) -> None:
    assert (
        processing_times.pace(data, rerun=False, profile="essai") == {}
    )  # no history: the page keeps 10
    session_id = processed(data, recording)
    first = processing_times.pace(data, rerun=False, profile="essai")
    assert set(first) == {"transcribe", "align", "diarize", "attribute"}
    assert all(v > 0 for v in first.values())
    assert processing_times.pace(data, rerun=True, profile="essai") == {}

    versions.request_rerun(data, session_id, "transcribe", attendees=None, profile="essai")
    assert Processor(data, FAKE_CHAIN).run_job(claim(data)).error is None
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
    rerun = client.get(f"/api/seances/{session_id}").json()["pace"]
    assert set(rerun) == {"transcribe", "align", "attribute"}  # the rerun's, not the first's

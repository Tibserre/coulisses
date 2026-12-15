"""The time the processing under way started, measured by the service: a resume starts it
again, the runs reused from an earlier processing keep theirs."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from coulisses_app import jobs
from coulisses_app.api import create_app
from coulisses_app.paths import DataDir
from coulisses_app.processing import Processor
from coulisses_app.storage.db import connect

from .conftest import FAKE_CHAIN, local_client
from .test_import_attend import claim, import_


@pytest.fixture
def client(data: DataDir) -> TestClient:
    return local_client(create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None))


def started(client: TestClient, session_id: str) -> str | None:
    return client.get(f"/api/seances/{session_id}").json()["session"]["processing_started_at"]


def test_only_a_running_processing_says_when_it_started(
    client: TestClient, data: DataDir, recording: Path
) -> None:
    session_id = import_(client, recording)
    assert started(client, session_id) is None  # in the queue

    job = claim(data)
    assert job is not None
    conn = connect(data)
    try:
        first = conn.execute("SELECT started_at FROM job WHERE id = ?", (job.id,)).fetchone()[0]
        assert started(client, session_id) == first

        jobs.finish(conn, job.id, error="arrêté")
        assert started(client, session_id) is None  # stopped

        assert jobs.requeue(conn, job.id)
        conn.execute("UPDATE job SET started_at = '2000-01-01T00:00:00Z' WHERE id = ?", (job.id,))
        conn.commit()
    finally:
        conn.close()
    claim(data)  # « Reprendre »: taken again
    again = started(client, session_id)
    assert again is not None and again > "2000-01-01T00:00:00Z"


def test_the_list_gives_the_stages_of_a_processing_under_way(
    client: TestClient, data: DataDir, recording: Path
) -> None:
    session_id = import_(client, recording)

    def listed() -> dict[str, object]:
        return next(s for s in client.get("/api/seances").json() if s["id"] == session_id)

    assert listed()["processing_stages"] is None  # in the queue: nothing runs
    claim(data)
    stages = listed()["processing_stages"]
    page = client.get(f"/api/seances/{session_id}").json()["stages"]
    assert stages == page  # the same reading as the session page


def test_a_damaged_provenance_spoils_neither_the_list_nor_its_page(
    client: TestClient, data: DataDir, recording: Path
) -> None:
    session_id, other = import_(client, recording), import_(client, recording)
    job = claim(data)
    assert job is not None
    assert Processor(data, FAKE_CHAIN).run_job(job).error is None
    conn = connect(data)
    try:
        with conn:  # under way again, its runs made
            conn.execute("UPDATE job SET state = 'running' WHERE id = ?", (job.id,))
        run_id = conn.execute(
            "SELECT id FROM run WHERE job_id = ? AND stage = 'diarize'", (job.id,)
        ).fetchone()["id"]
    finally:
        conn.close()
    damaged = data.run_dir(session_id, run_id) / "provenance.json"
    for content in (b'{"status": ', b"\xff\xfe"):
        damaged.write_bytes(content)
        listed = client.get("/api/seances")
        assert listed.status_code == 200
        found = {s["id"]: s for s in listed.json()}
        assert other in found
        stages = found[session_id]["processing_stages"]
        assert stages == client.get(f"/api/seances/{session_id}").json()["stages"]
        of = {s["stage"]: s for s in stages}
        assert of["diarize"]["state"] == "succeeded" and of["diarize"]["provenance_unreadable"]
        assert not of["transcribe"]["provenance_unreadable"]
    damaged.unlink()  # still running, its progress damaged
    conn = connect(data)
    try:
        with conn:
            conn.execute("UPDATE run SET status = 'running' WHERE id = ?", (run_id,))
    finally:
        conn.close()
    (damaged.parent / "progress.json").write_bytes(b"\xff\xfe")
    assert client.get("/api/seances").status_code == 200

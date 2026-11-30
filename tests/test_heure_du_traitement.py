"""The time the processing under way started, measured by the service: a resume starts it
again, the runs reused from an earlier processing keep theirs."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from coulisses_app import jobs
from coulisses_app.api import create_app
from coulisses_app.paths import DataDir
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

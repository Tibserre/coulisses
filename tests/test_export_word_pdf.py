"""A session exported in Word, PDF or Markdown (ADR 0098): the same content as the Markdown
export, in the export folder or where macOS's « Enregistrer » window says."""

from __future__ import annotations

import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from coulisses_app import exports
from coulisses_app.api import create_app
from coulisses_app.paths import DataDir

from .conftest import FAKE_CHAIN, local_client
from .test_spaces_api import processed_session


@pytest.fixture
def client(data: DataDir) -> TestClient:
    return local_client(create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None))


def exported(client: TestClient, session_id: str, **asked: object) -> dict:
    answer = client.post(f"/api/seances/{session_id}/exporter", json=asked)
    assert answer.status_code == 200, answer.text
    return answer.json()


@pytest.mark.parametrize("fmt", ["docx", "pdf", "md"])
def test_each_format_is_written_in_the_export_folder(
    client: TestClient, data: DataDir, recording: Path, tmp_path: Path, fmt: str
) -> None:
    session_id = processed_session(client, data, recording)
    client.patch(f"/api/seances/{session_id}", json={"title": "Répétition « été »"})
    folder = tmp_path / "exports"
    folder.mkdir()
    client.put("/api/export", json={"dossier": str(folder)})

    made = exported(client, session_id, contenu="transcript", format=fmt, ou="dossier")

    path = Path(made["fichier"])
    assert path.parent == folder.resolve() and path.suffix == f".{fmt}"
    assert "Répétition « été »" in path.name and made["resume"] is None
    content = path.read_bytes()
    if fmt == "docx":
        with zipfile.ZipFile(path) as word:
            assert "Répétition « été »" in word.read("word/document.xml").decode()
    elif fmt == "pdf":
        assert content.startswith(b"%PDF-")
    else:
        assert content.decode().startswith("# Répétition « été »")
    again = client.post(
        f"/api/seances/{session_id}/exporter",
        json={"contenu": "transcript", "format": fmt, "ou": "dossier"},
    )
    assert again.status_code == 409  # never replaced unasked
    assert exported(
        client, session_id, contenu="transcript", format=fmt, ou="dossier", remplacer=True
    )["fichier"]


def test_elsewhere_is_where_the_user_says_or_nowhere(
    client: TestClient,
    data: DataDir,
    recording: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session_id = processed_session(client, data, recording)
    elsewhere = tmp_path / "ailleurs"
    elsewhere.mkdir()
    proposed: list[str] = []

    def cancelled(name: str) -> None:
        proposed.append(name)

    monkeypatch.setattr(exports, "choose_file", cancelled)
    assert exported(client, session_id, contenu="transcript", format="pdf")["fichier"] is None
    assert proposed[0].endswith(".pdf") and list(elsewhere.iterdir()) == []

    monkeypatch.setattr(exports, "choose_file", lambda _: str(elsewhere / "pour Léa"))
    made = exported(client, session_id, contenu="transcript", format="docx")
    assert made["fichier"] == str(elsewhere / "pour Léa.docx")
    assert (elsewhere / "pour Léa.docx").is_file()
    # macOS asked about « pour Léa », not about the file written: not replaced unasked.
    again = client.post(
        f"/api/seances/{session_id}/exporter", json={"contenu": "transcript", "format": "docx"}
    )
    assert again.status_code == 409


def test_only_a_file_just_exported_is_shown_in_the_finder(
    client: TestClient,
    data: DataDir,
    recording: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session_id = processed_session(client, data, recording)
    monkeypatch.setattr(exports, "choose_file", lambda _: str(tmp_path / "a.md"))
    path = exported(client, session_id, contenu="transcript", format="md")["fichier"]
    opened: list[list[str]] = []
    monkeypatch.setattr(exports.subprocess, "run", lambda args, **_: opened.append(args))

    assert client.post("/api/montrer", json={"fichier": "/etc/hosts"}).status_code == 404
    assert client.post("/api/montrer", json={"fichier": path}).status_code == 200
    assert opened == [["open", "-R", path]]


def test_nothing_in_the_text_is_fetched() -> None:
    from coulisses_app import documents

    made = documents.html(
        "**[00:01] Léa** : ![x](https://exemple.fr/a.png) <img src=x> <https://a.fr>"
    )
    assert "<img" not in made and "href" not in made


def test_a_summary_asked_but_not_there_is_refused(
    client: TestClient,
    data: DataDir,
    recording: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session_id = processed_session(client, data, recording)
    folder = tmp_path / "exports"
    folder.mkdir()
    client.put("/api/export", json={"dossier": str(folder)})
    monkeypatch.setattr(exports, "choose_file", lambda _: pytest.fail("asked where"))
    url = f"/api/seances/{session_id}/exporter"
    for asked in (
        {"contenu": "tout", "ou": "dossier"},
        {"contenu": "resume", "ou": "ailleurs"},  # refused before macOS asks where
        {"contenu": "resume", "resume": 999, "ou": "dossier"},
    ):
        refused = client.post(url, json={**asked, "format": "md"})
        assert refused.status_code == 422 and "résumé est introuvable" in refused.json()["detail"]
    assert list(folder.iterdir()) == []

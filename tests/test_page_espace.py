"""The space page: several glossary terms at once, a CSV list, several sessions moved."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from coulisses_app.api import create_app
from coulisses_app.glossary_lists import from_csv, key
from coulisses_app.paths import DataDir
from coulisses_app.spaces import SpaceError

from .conftest import FAKE_CHAIN, local_client


@pytest.fixture
def client(data: DataDir) -> TestClient:
    return local_client(create_app(data, FAKE_CHAIN, profile="essai", processor=None, web_dir=None))


def _space(client: TestClient) -> int:
    space = client.post("/api/espaces", json={"name": "Troupe"}).json()
    client.post(f"/api/espaces/{space['id']}/glossaire", json={"term": "Aliénor"})
    return space["id"]


def test_terms_are_recognised_without_case_or_accents() -> None:
    assert key(" ALIENOR ") == key("aliénor") == key("Aliénor")
    assert key("impro  match") == key("Impro match")


def test_pasted_terms_skip_those_already_there_and_undo_removes_them(
    client: TestClient,
) -> None:
    space = _space(client)
    texte = "alienor, Zélie\ncaucus,, zelie"
    preview = client.post(f"/api/espaces/{space}/glossaire/lot/apercu", json={"texte": texte})
    assert preview.status_code == 200, preview.text
    assert [t["term"] for t in preview.json()["to_add"]] == ["Zélie", "caucus"]
    assert [t["term"] for t in preview.json()["already"]] == ["alienor", "zelie"]
    added = client.post(f"/api/espaces/{space}/glossaire/lot", json={"texte": texte}).json()
    entries = added["entries"]
    assert len(entries) == 2
    glossary = client.get(f"/api/espaces/{space}/glossaire").json()
    assert len(glossary) == 3

    undone = client.post(f"/api/espaces/{space}/glossaire/annuler-ajout", json={"entrees": entries})
    assert undone.status_code == 204
    assert [e["term"] for e in client.get(f"/api/espaces/{space}/glossaire").json()] == ["Aliénor"]
    # Undone already: nothing left to take, and it says so.
    again = client.post(f"/api/espaces/{space}/glossaire/annuler-ajout", json={"entrees": entries})
    assert again.status_code == 409


def test_undo_never_takes_a_term_of_another_space(client: TestClient) -> None:
    space = _space(client)
    other = client.post("/api/espaces", json={"name": "Autre"}).json()["id"]
    theirs = client.post(f"/api/espaces/{other}/glossaire", json={"term": "frigo"}).json()
    response = client.post(
        f"/api/espaces/{space}/glossaire/annuler-ajout", json={"entrees": [theirs]}
    )
    assert response.status_code == 409
    assert len(client.get(f"/api/espaces/{other}/glossaire").json()) == 1


def test_a_csv_list_is_previewed_then_added(client: TestClient) -> None:
    space = _space(client)
    csv = (
        "Terme;Graphies fautives\n"
        "Aliénor;Aliénore\n"
        "Mme Loyal;Madame Loyale, Mme Loyale\n"
        ";Katy, Kati\n"
        "#N/A;\n"
        "\n"
        "caucus\n"
    ).encode("cp1252")
    files = {"fichier": ("Glossaire.csv", csv, "text/csv")}
    preview = client.post(f"/api/espaces/{space}/glossaire/import/apercu", files=files).json()
    assert [t["term"] for t in preview["to_add"]] == ["Mme Loyal", "caucus"]
    assert [t["term"] for t in preview["already"]] == ["Aliénor"]
    assert [(u["line"], u["missing"]) for u in preview["unreadable"]] == [
        (4, "Pas de terme"),
        (5, "Cellule en erreur"),
    ]
    added = client.post(f"/api/espaces/{space}/glossaire/import", files=files)
    assert added.status_code == 201, added.text
    loyal = next(e for e in added.json()["entries"] if e["term"] == "Mme Loyal")
    assert loyal["variants"] == ["Madame Loyale", "Mme Loyale"]


def test_a_comma_separated_csv_is_read_too() -> None:
    lines, unreadable = from_csv(b'Terme,Graphies fautives\nCathy,"Kathy, Kati"\n')
    assert unreadable == []
    assert [(line.term, line.variants, line.line) for line in lines] == [
        ("Cathy", ["Kathy", "Kati"], 2)
    ]


def test_other_files_and_big_files_are_refused(client: TestClient) -> None:
    space = _space(client)
    docx = {"fichier": ("Notes.docx", b"PK", "application/octet-stream")}
    response = client.post(f"/api/espaces/{space}/glossaire/import/apercu", files=docx)
    assert response.status_code == 422
    big = {"fichier": ("Liste.csv", b"a\n" * (3 * 1024 * 1024), "text/csv")}
    response = client.post(f"/api/espaces/{space}/glossaire/import/apercu", files=big)
    assert response.status_code == 422
    assert "5 Mo" in response.text


def test_the_csv_template_is_served_by_the_app(client: TestClient) -> None:
    response = client.get("/api/glossaire/modele.csv")
    assert response.status_code == 200
    lines, unreadable = from_csv(response.content)
    assert lines and not unreadable


def _import(client: TestClient, recording: Path, space: int) -> str:
    with recording.open("rb") as f:
        response = client.post(
            "/api/seances",
            files={"fichier": ("a.wav", f, "audio/wav")},
            data={"espace": str(space)},
        )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_several_sessions_move_at_once_or_none(client: TestClient, recording: Path) -> None:
    space = _space(client)
    project = client.post(f"/api/espaces/{space}/projets", json={"name": "Spectacle"}).json()
    sessions = [_import(client, recording, space) for _ in range(2)]
    moved = client.put("/api/seances/projet", json={"seances": sessions, "projet": project["id"]})
    assert moved.status_code == 200, moved.text
    assert {s["project_id"] for s in moved.json()} == {project["id"]}

    other = client.post("/api/espaces", json={"name": "Autre"}).json()["id"]
    stranger = _import(client, recording, other)
    refused = client.put(
        "/api/seances/projet", json={"seances": [stranger, sessions[0]], "projet": None}
    )
    assert refused.status_code == 200  # no project fits every space
    refused = client.put(
        "/api/seances/projet", json={"seances": [stranger, *sessions], "projet": project["id"]}
    )
    assert refused.status_code == 422, refused.text
    still = {s["id"]: s["project_id"] for s in client.get("/api/seances").json()}
    assert still[sessions[0]] is None and still[sessions[1]] == project["id"]  # all or nothing

    back = client.put("/api/seances/projet", json={"seances": sessions, "projet": None})
    assert {s["project_id"] for s in back.json()} == {None}


def test_undo_keeps_a_term_changed_since(client: TestClient) -> None:
    space = _space(client)
    added = client.post(f"/api/espaces/{space}/glossaire/lot", json={"texte": "Zélie, mime"})
    entries = added.json()["entries"]
    client.patch(f"/api/glossaire/{entries[0]['id']}", json={"variants": ["Zélia"]})
    response = client.post(
        f"/api/espaces/{space}/glossaire/annuler-ajout", json={"entrees": entries}
    )
    assert response.status_code == 409
    assert len(client.get(f"/api/espaces/{space}/glossaire").json()) == 3


def test_semicolon_columns_keep_every_wrong_spelling() -> None:
    lines, unreadable = from_csv(
        b"Terme;Graphies fautives\nMme Loyal;Madame Loyale, Mme Loyale, M. Loyal\n"
        b"Cathy;Kathy, Kati, Cati\nfrigo;frego;une note\n"
    )
    assert [(line.term, line.variants) for line in lines] == [
        ("Mme Loyal", ["Madame Loyale", "Mme Loyale", "M. Loyal"]),
        ("Cathy", ["Kathy", "Kati", "Cati"]),
    ]
    assert [(u.line, u.missing) for u in unreadable] == [(4, "Colonne en trop")]


def test_utf16_is_read_and_binary_refused() -> None:
    lines, _ = from_csv("Terme\tGraphies fautives\nAliénor\tAlienor\n".encode("utf-16"))
    assert [(line.term, line.variants) for line in lines] == [("Aliénor", ["Alienor"])]
    with pytest.raises(SpaceError):
        from_csv(b"Terme;x\x00y\n")


def test_a_term_twice_in_a_list_keeps_both_wrong_spellings(client: TestClient) -> None:
    space = _space(client)
    csv = b"Cathy;Kathy\ncathy;Kati\n"
    files = {"fichier": ("g.csv", csv, "text/csv")}
    added = client.post(f"/api/espaces/{space}/glossaire/import", files=files).json()
    assert [(e["term"], e["variants"]) for e in added["entries"]] == [("Cathy", ["Kathy", "Kati"])]
    assert [t["term"] for t in added["already"]] == ["cathy"]


def test_a_list_without_header_starting_with_a_bare_term() -> None:
    lines, _ = from_csv(b"caucus\nCathy;Kathy, Kati\n")
    assert [(line.term, line.variants) for line in lines] == [
        ("caucus", []),
        ("Cathy", ["Kathy", "Kati"]),
    ]

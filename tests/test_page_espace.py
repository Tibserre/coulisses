"""The space page: several glossary terms at once, a CSV list, several sessions moved."""

from __future__ import annotations

import unicodedata
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from coulisses_app.api import create_app
from coulisses_app.glossary_lists import from_csv, from_xlsx, key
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
    assert [t["term"] for t in preview["to_complete"]] == ["Aliénor"]
    assert preview["already"] == []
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


def test_an_excel_list_is_read_like_a_csv(client: TestClient) -> None:
    import io

    import openpyxl

    space = _space(client)
    book = openpyxl.Workbook()
    sheet = book.active
    assert sheet is not None
    for row in (
        ["Terme", "Graphies fautives"],
        ["Aliénor", "Alienor"],
        ["Cathy", "Kathy, Kati"],
        [None, "Katy"],
        ["#N/A", None],
        [2024, None],
    ):
        sheet.append(row)
    out = io.BytesIO()
    book.save(out)
    files = {"fichier": ("Glossaire.xlsx", out.getvalue(), "application/octet-stream")}
    preview = client.post(f"/api/espaces/{space}/glossaire/import/apercu", files=files).json()
    assert [(t["term"], t["variants"]) for t in preview["to_add"]] == [
        ("Cathy", ["Kathy", "Kati"]),
        ("2024", []),
    ]
    assert [t["term"] for t in preview["to_complete"]] == ["Aliénor"]
    assert preview["already"] == []
    assert [(u["line"], u["missing"]) for u in preview["unreadable"]] == [
        (4, "Pas de terme"),
        (5, "Cellule en erreur"),
    ]


def test_a_damaged_excel_file_is_refused(client: TestClient) -> None:
    space = _space(client)
    files = {"fichier": ("Glossaire.xlsx", b"PK pas un classeur", "application/octet-stream")}
    response = client.post(f"/api/espaces/{space}/glossaire/import/apercu", files=files)
    assert response.status_code == 422
    assert "Excel" in response.text


def test_the_excel_template_is_served_by_the_app(client: TestClient) -> None:
    response = client.get("/api/glossaire/modele.xlsx")
    assert response.status_code == 200
    lines, unreadable = from_xlsx(response.content)
    assert [line.term for line in lines] == ["Aliénor", "caucus", "Mme Loyal"]
    assert not unreadable


def _book(*sheets: list[list[object]]) -> bytes:
    import io

    import openpyxl

    book = openpyxl.Workbook()
    first = book.active
    assert first is not None
    for index, rows in enumerate(sheets):
        sheet = first if index == 0 else book.create_sheet(f"Feuille {index + 1}")
        for row in rows:
            sheet.append(row)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def test_formulas_without_result_and_dates_are_unreadable() -> None:
    import datetime

    lines, unreadable = from_xlsx(
        _book(
            [
                ["Loyal", '="Loyale"'],
                ['=A1&"e"', None],
                ["Cathy", "Kathy"],
                [datetime.date(2024, 1, 2), None],
                ["Zélie", 0.5],
                ["Cathy", "#N/A"],
            ]
        )
    )
    assert [line.term for line in lines] == ["Cathy"]
    assert [(u.line, u.missing) for u in unreadable] == [
        (1, "Formule sans résultat"),
        (2, "Formule sans résultat"),
        (4, "Date"),
        (5, "Pas du texte"),
        (6, "Cellule en erreur"),
    ]


def test_terms_on_a_second_sheet_refuse_the_file() -> None:
    with pytest.raises(SpaceError, match="Feuille 2"):
        from_xlsx(_book([["Cathy"]], [["Zélie"]]))
    lines, _ = from_xlsx(_book([["Cathy"]], []))
    assert [line.term for line in lines] == ["Cathy"]


def test_a_big_excel_file_is_refused() -> None:
    with pytest.raises(SpaceError, match="5 Mo"):
        from_xlsx(b"PK" * (3 * 1024 * 1024))


def test_an_array_formula_without_result_is_unreadable() -> None:
    import io

    import openpyxl
    from openpyxl.worksheet.formula import ArrayFormula

    book = openpyxl.Workbook()
    sheet = book.active
    assert sheet is not None
    sheet["A1"] = ArrayFormula("A1", '=UPPER("x")')
    out = io.BytesIO()
    book.save(out)
    lines, unreadable = from_xlsx(out.getvalue())
    assert not lines
    assert [(u.line, u.missing) for u in unreadable] == [(1, "Formule sans résultat")]


def test_too_many_rows_refuse_the_file(monkeypatch: pytest.MonkeyPatch) -> None:
    from coulisses_app import glossary_lists

    monkeypatch.setattr(glossary_lists, "MAX_ROWS", 2)
    with pytest.raises(SpaceError, match="Trop de lignes"):
        from_xlsx(_book([["a"], ["b"], ["c"]]))


def test_a_term_already_there_gains_the_new_wrong_spellings_and_undo_takes_only_them(
    client: TestClient,
) -> None:
    space = client.post("/api/espaces", json={"name": "Troupe"}).json()["id"]
    url = f"/api/espaces/{space}/glossaire"
    client.post(url, json={"term": "caucus", "variants": ["cocus"]})
    client.post(url, json={"term": "Aliénor", "category": "lieu"})
    before = client.get(url).json()
    csv = (
        "Terme;Graphies fautives\nCaucus;Cocus, kokus, KOKUS\ncaucus;kokus, cokus\n"
        "Aliénor;aliénor, Alienor\nfrigo;frigau\ncaucus;cocus\n"
    )
    file = {"fichier": ("liste.csv", csv.encode(), "text/csv")}
    preview = client.post(f"{url}/import/apercu", files=file).json()
    assert [t["term"] for t in preview["to_add"]] == ["frigo"]
    assert [(t["term"], t["variants"], t["line"]) for t in preview["to_complete"]] == [
        ("caucus", ["kokus", "cokus"], 2),
        ("Aliénor", ["Alienor"], 4),
    ]
    assert [t["line"] for t in preview["already"]] == [3, 6]
    assert client.get(url).json() == before  # nothing done by the preview

    added = client.post(f"{url}/import", files=file).json()
    glossary = {e["term"]: e for e in client.get(url).json()}
    assert glossary["caucus"]["variants"] == ["cocus", "kokus", "cokus"]
    assert glossary["Aliénor"]["variants"] == ["Alienor"]
    assert glossary["Aliénor"]["category"] == "lieu"

    undo = {"entrees": added["entries"], "completes": added["completed"]}
    assert client.post(f"{url}/annuler-ajout", json=undo).status_code == 204
    assert client.get(url).json() == before
    assert client.post(f"{url}/annuler-ajout", json=undo).status_code == 409
    assert client.post(f"{url}/annuler-ajout", json={}).status_code == 422


def test_undo_takes_nothing_once_a_completed_term_changed(client: TestClient) -> None:
    space = _space(client)
    url = f"/api/espaces/{space}/glossaire"
    file = {"fichier": ("l.csv", "Aliénor;Alienor\nfrigo;\n".encode(), "text/csv")}
    added = client.post(f"{url}/import", files=file).json()
    undo = {"entrees": added["entries"], "completes": added["completed"]}
    forged = [{**added["completed"][0], "added": ["autre"]}]
    assert client.post(f"{url}/annuler-ajout", json={"completes": forged}).status_code == 409

    entry = added["completed"][0]["entry"]["id"]
    client.patch(f"/api/glossaire/{entry}", json={"variants": ["Alienor", "Aliénore"]})
    assert client.post(f"{url}/annuler-ajout", json=undo).status_code == 409
    kept = {e["term"]: e["variants"] for e in client.get(url).json()}
    assert kept == {"Aliénor": ["Alienor", "Aliénore"], "frigo": []}


def test_accents_encoded_otherwise_are_the_same_spelling(client: TestClient) -> None:
    space = client.post("/api/espaces", json={"name": "Troupe"}).json()["id"]
    url = f"/api/espaces/{space}/glossaire"
    client.post(url, json={"term": "Aliénor", "variants": ["Aliénore"]})
    csv = unicodedata.normalize("NFD", "Aliénor;Aliénor, Aliénore\n").encode()
    preview = client.post(
        f"{url}/import/apercu", files={"fichier": ("l.csv", csv, "text/csv")}
    ).json()
    assert preview["to_complete"] == [] and len(preview["already"]) == 1

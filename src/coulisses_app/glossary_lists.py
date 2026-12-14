"""Several glossary terms at once: typed or pasted, or read from a CSV file.

A term already in the space's glossary is recognised without case or accents
(« aliénor » is « Aliénor »); it is shown apart and never added twice.
"""

from __future__ import annotations

import csv
import io
import json
import sqlite3
import unicodedata

from pydantic import BaseModel

from coulisses_app.paths import DataDir
from coulisses_app.spaces import ConflictError, GlossaryEntry, SpaceError, entry_of, get_space
from coulisses_app.storage.db import connect, now_iso

MAX_FILE_BYTES = 5 * 1024 * 1024
"""shortcut: 5 Mo, the example of the mock-ups; to set once the user decides."""

TEMPLATE_CSV = (
    "Terme;Graphies fautives\nAliénor;Aliénore, Alienor\ncaucus;\nMme Loyal;Madame Loyale\n"
)
"""The template offered by « Modèle CSV », served by the app (P1)."""


EXCEL_ERRORS = {
    "#N/A",
    "#REF!",
    "#NAME?",
    "#NOM?",
    "#VALUE!",
    "#VALEUR!",
    "#DIV/0!",
    "#NULL!",
    "#NUL!",
    "#NUM!",
}
"""Excel's error values, exported as text in a CSV."""


class Line(BaseModel):
    term: str
    variants: list[str]
    line: int | None = None
    """Its line in the file; None for typed terms."""


class Unreadable(BaseModel):
    line: int
    missing: str
    content: str


class Preview(BaseModel):
    to_add: list[Line]
    already: list[Line]
    """Already in the glossary, or twice in the list."""
    unreadable: list[Unreadable]


class Added(BaseModel):
    entries: list[GlossaryEntry]
    already: list[Line]
    unreadable: list[Unreadable]


def key(term: str) -> str:
    """The same term, whatever its case, accents and spaces."""
    bare = unicodedata.normalize("NFKD", term.casefold())
    return " ".join("".join(c for c in bare if not unicodedata.combining(c)).split())


def _variants(cell: str) -> list[str]:
    return [v.strip() for v in cell.split(",") if v.strip()]


def from_text(text: str) -> list[Line]:
    """Terms typed or pasted, separated by commas or line breaks."""
    return [
        Line(term=t.strip(), variants=[]) for t in text.replace("\n", ",").split(",") if t.strip()
    ]


def _decode(raw: bytes) -> str:
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = raw.decode("utf-16")
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            # Excel in French saves CSV in Windows-1252.
            try:
                text = raw.decode("cp1252")
            except UnicodeDecodeError as exc:
                raise SpaceError("Ce fichier n'est pas un CSV lisible.") from exc
    if "\x00" in text:
        raise SpaceError("Ce fichier n'est pas un CSV lisible.")
    return text


def from_csv(raw: bytes) -> tuple[list[Line], list[Unreadable]]:
    """Two columns, « Terme » and « Graphies fautives » (comma-separated).

    Anything else on a line makes it unreadable, shown with its content (P8).
    """
    if len(raw) > MAX_FILE_BYTES:
        raise SpaceError("Fichier trop gros : 5 Mo au plus.")
    text = _decode(raw)
    # Wrong spellings are comma-separated: a « ; » or a tab anywhere is the columns'.
    delimiter = ";" if ";" in text else "\t" if "\t" in text else ","
    lines: list[Line] = []
    unreadable: list[Unreadable] = []
    csv.field_size_limit(MAX_FILE_BYTES)
    try:
        rows = list(csv.reader(io.StringIO(text), delimiter=delimiter))
    except csv.Error as exc:
        raise SpaceError("Ce fichier n'est pas un CSV lisible.") from exc
    for number, row in enumerate(rows, start=1):
        cells = [c.strip() for c in row]
        if not any(cells):
            continue
        if number == 1 and key(cells[0]) == "terme":
            continue
        term = cells[0]
        variants = _variants(cells[1]) if len(cells) > 1 else []
        if any(cells[2:]):
            content = delimiter.join(cells)
            unreadable.append(Unreadable(line=number, missing="Colonne en trop", content=content))
        elif not term:
            unreadable.append(
                Unreadable(line=number, missing="Pas de terme", content=", ".join(variants))
            )
        elif term.upper() in EXCEL_ERRORS:
            unreadable.append(Unreadable(line=number, missing="Cellule en erreur", content=term))
        else:
            lines.append(Line(term=term, variants=variants, line=number))
    return lines, unreadable


def _sort(
    conn: sqlite3.Connection, space_id: int, lines: list[Line]
) -> tuple[list[Line], list[Line]]:
    seen = {
        key(r[0])
        for r in conn.execute(
            "SELECT term FROM glossary_entry WHERE space_id = ? AND archived_at IS NULL",
            (space_id,),
        )
    }
    to_add: dict[str, Line] = {}
    already: list[Line] = []
    for line in lines:
        k = key(line.term)
        if k in to_add:
            # Twice in the list: its wrong spellings join the first one's.
            first = to_add[k]
            first.variants = list(dict.fromkeys([*first.variants, *line.variants]))
            already.append(line)
        elif k in seen:
            already.append(line)
        else:
            to_add[k] = line.model_copy(deep=True)
    return list(to_add.values()), already


def preview(
    data: DataDir, space_id: int, lines: list[Line], unreadable: list[Unreadable] | None = None
) -> Preview:
    conn = connect(data)
    try:
        get_space(conn, space_id)
        to_add, already = _sort(conn, space_id, lines)
        return Preview(to_add=to_add, already=already, unreadable=unreadable or [])
    finally:
        conn.close()


def add(
    data: DataDir, space_id: int, lines: list[Line], unreadable: list[Unreadable] | None = None
) -> Added:
    """Adds the terms not yet there, all or nothing."""
    conn = connect(data)
    try:
        get_space(conn, space_id)
        to_add, already = _sort(conn, space_id, lines)
        created = now_iso()
        ids: list[int] = []
        with conn:
            for line in to_add:
                variants = list(dict.fromkeys(line.variants))
                cursor = conn.execute(
                    "INSERT INTO glossary_entry (space_id, term, variants, created_at)"
                    " VALUES (?, ?, ?, ?)",
                    (space_id, line.term, json.dumps(variants, ensure_ascii=False), created),
                )
                assert cursor.lastrowid is not None
                ids.append(cursor.lastrowid)
        entries = [
            entry_of(conn.execute("SELECT * FROM glossary_entry WHERE id = ?", (i,)).fetchone())
            for i in ids
        ]
        return Added(entries=entries, already=already, unreadable=unreadable or [])
    finally:
        conn.close()


def undo_add(data: DataDir, space_id: int, added: list[GlossaryEntry]) -> None:
    """« Annuler » right after an addition: the terms it added go, all or none.

    Only the entries of one addition, each still as it was added; an entry
    changed since is the user's work and stays (P8): the undo is refused.
    """
    conn = connect(data)
    try:
        get_space(conn, space_id)
        batches: set[str] = set()
        for given in added:
            row = conn.execute(
                "SELECT * FROM glossary_entry WHERE id = ? AND space_id = ?",
                (given.id, space_id),
            ).fetchone()
            if row is None or entry_of(row) != given:
                raise ConflictError(
                    "Ces termes ont changé depuis leur ajout : ils restent dans le glossaire."
                )
            # shortcut: created_at is to the second, two additions within one second
            # pass as one; each entry must still be as returned, so nothing changed is lost.
            batches.add(row["created_at"])
        if len(batches) > 1:
            raise ConflictError("Ces termes ne viennent pas d'un même ajout.")
        with conn:
            conn.executemany("DELETE FROM glossary_entry WHERE id = ?", [(g.id,) for g in added])
    finally:
        conn.close()

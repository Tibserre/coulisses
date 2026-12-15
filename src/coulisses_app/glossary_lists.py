"""Several glossary terms at once: typed or pasted, or read from a CSV file.

A term already in the space's glossary is recognised without case or accents
(« aliénor » is « Aliénor »); it is shown apart and never added twice.
"""

from __future__ import annotations

import csv
import datetime
import io
import json
import sqlite3
import unicodedata

import openpyxl
from pydantic import BaseModel

from coulisses_app.paths import DataDir
from coulisses_app.spaces import ConflictError, GlossaryEntry, SpaceError, entry_of, get_space
from coulisses_app.storage.db import connect, now_iso

MAX_FILE_BYTES = 5 * 1024 * 1024
"""shortcut: 5 Mo, the example of the mock-ups; to set once the user decides."""

MAX_ROWS = 50_000
"""shortcut: a guard against a small file that unpacks huge; far above any glossary."""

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


class Completion(BaseModel):
    """A term already there, to which the list brings wrong spellings it did not have."""

    id: int
    term: str
    """As the glossary writes it."""
    variants: list[str]
    """The new ones only."""
    line: int | None = None


class Preview(BaseModel):
    to_add: list[Line]
    to_complete: list[Completion]
    already: list[Line]
    """Already in the glossary with nothing new, or twice in the list."""
    unreadable: list[Unreadable]


class Completed(BaseModel):
    entry: GlossaryEntry
    """As it is once completed."""
    added: list[str]
    """The wrong spellings it gained: what the undo takes back."""


class Added(BaseModel):
    entries: list[GlossaryEntry]
    completed: list[Completed]
    already: list[Line]
    unreadable: list[Unreadable]


def key(term: str) -> str:
    """The same term, whatever its case, accents and spaces."""
    bare = unicodedata.normalize("NFKD", term.casefold())
    return " ".join("".join(c for c in bare if not unicodedata.combining(c)).split())


def _spelling(text: str) -> str:
    """The same spelling, whatever its case and how its accents are encoded."""
    return unicodedata.normalize("NFC", text).casefold()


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
    csv.field_size_limit(MAX_FILE_BYTES)
    try:
        rows = list(csv.reader(io.StringIO(text), delimiter=delimiter))
    except csv.Error as exc:
        raise SpaceError("Ce fichier n'est pas un CSV lisible.") from exc
    return _read_rows(rows, delimiter)


def from_xlsx(raw: bytes) -> tuple[list[Line], list[Unreadable]]:
    """The first sheet of an Excel file, laid out as the CSV."""
    if len(raw) > MAX_FILE_BYTES:
        raise SpaceError("Fichier trop gros : 5 Mo au plus.")
    try:
        values = openpyxl.load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        formulas = openpyxl.load_workbook(io.BytesIO(raw), read_only=True, data_only=False)
    except Exception as exc:  # openpyxl raises many kinds on a damaged or foreign file
        raise SpaceError("Ce fichier n'est pas un fichier Excel lisible.") from exc
    try:
        for other in values.worksheets[1:]:
            if any(any(v is not None for v in row) for row in other.iter_rows(values_only=True)):
                raise SpaceError(
                    f"Ce classeur a des termes sur plusieurs feuilles (« {other.title} ») :"
                    " seule la première est lue. Rassemblez-les sur une seule feuille."
                )
        rows: list[list[str]] = []
        unreadable: list[Unreadable] = []
        pairs = zip(
            values.worksheets[0].iter_rows(values_only=True),
            formulas.worksheets[0].iter_rows(values_only=True),
            strict=False,
        )
        for number, (shown, written) in enumerate(pairs, start=1):
            if number > MAX_ROWS:
                raise SpaceError(f"Trop de lignes : {MAX_ROWS} au plus.")
            problem = _cell_problem(shown, written)
            if problem is not None:
                unreadable.append(Unreadable(line=number, missing=problem[0], content=problem[1]))
                rows.append([])  # keeps the numbering; shown above, not read
            else:
                rows.append(["" if v is None else str(v) for v in shown])
    finally:
        values.close()
        formulas.close()
    lines, others = _read_rows(rows, " | ")
    return lines, sorted([*unreadable, *others], key=lambda u: u.line)


def _cell_problem(shown: tuple[object, ...], written: tuple[object, ...]) -> tuple[str, str] | None:
    """A cell whose value is not what Excel shows: a formula never computed, a date."""
    for value, formula in zip(shown, written, strict=False):
        if value is None and formula is not None:
            # A plain formula is text; an array formula an object holding its text.
            return "Formule sans résultat", str(getattr(formula, "text", formula))
        if isinstance(value, datetime.date | datetime.time | datetime.timedelta):
            return "Date", str(value)
        if value is not None and (isinstance(value, bool) or not isinstance(value, str | int)):
            # A percentage, a decimal, a yes/no: Excel shows it otherwise than it is stored.
            return "Pas du texte", str(value)
    return None


def template_xlsx() -> bytes:
    """The template offered by « Modèle Excel », made by the app (P1)."""
    book = openpyxl.Workbook()
    sheet = book.active
    assert sheet is not None
    for row in csv.reader(io.StringIO(TEMPLATE_CSV), delimiter=";"):
        sheet.append(row)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def _read_rows(rows: list[list[str]], joiner: str) -> tuple[list[Line], list[Unreadable]]:
    lines: list[Line] = []
    unreadable: list[Unreadable] = []
    for number, row in enumerate(rows, start=1):
        cells = [c.strip() for c in row]
        if not any(cells):
            continue
        if number == 1 and key(cells[0]) == "terme":
            continue
        term = cells[0]
        variants = _variants(cells[1]) if len(cells) > 1 else []
        if any(cells[2:]):
            content = joiner.join(c for c in cells if c)
            unreadable.append(Unreadable(line=number, missing="Colonne en trop", content=content))
        elif not term:
            unreadable.append(
                Unreadable(line=number, missing="Pas de terme", content=", ".join(variants))
            )
        elif bad := next((c for c in cells[:2] if c.upper() in EXCEL_ERRORS), None):
            unreadable.append(Unreadable(line=number, missing="Cellule en erreur", content=bad))
        else:
            lines.append(Line(term=term, variants=variants, line=number))
    return lines, unreadable


def _entry(conn: sqlite3.Connection, entry_id: int) -> GlossaryEntry:
    return entry_of(
        conn.execute("SELECT * FROM glossary_entry WHERE id = ?", (entry_id,)).fetchone()
    )


def _set_variants(conn: sqlite3.Connection, entry_id: int, variants: list[str]) -> None:
    conn.execute(
        "UPDATE glossary_entry SET variants = ? WHERE id = ?",
        (json.dumps(variants, ensure_ascii=False), entry_id),
    )


def _sort(
    conn: sqlite3.Connection, space_id: int, lines: list[Line]
) -> tuple[list[Line], list[Completion], list[Line]]:
    there: dict[str, GlossaryEntry] = {}
    for row in conn.execute(
        "SELECT * FROM glossary_entry WHERE space_id = ? AND archived_at IS NULL ORDER BY id",
        (space_id,),
    ):
        there.setdefault(key(row["term"]), entry_of(row))
    to_add: dict[str, Line] = {}
    to_complete: dict[int, Completion] = {}
    already: list[Line] = []
    for line in lines:
        k = key(line.term)
        if k in to_add:
            # Twice in the list: its wrong spellings join the first one's.
            first = to_add[k]
            first.variants = list(dict.fromkeys([*first.variants, *line.variants]))
            already.append(line)
        elif (entry := there.get(k)) is not None:
            done = to_complete.get(entry.id)
            # Accents count: « Alienor » is a wrong spelling of « Aliénor ».
            known = {_spelling(v) for v in (entry.term, *entry.variants)}
            known |= {_spelling(v) for v in done.variants} if done else set()
            new: list[str] = []
            for variant in line.variants:
                if _spelling(variant) not in known:
                    known.add(_spelling(variant))
                    new.append(variant)
            if not new:
                already.append(line)
            elif done is None:
                to_complete[entry.id] = Completion(
                    id=entry.id, term=entry.term, variants=new, line=line.line
                )
            else:
                done.variants += new
                already.append(line)
        else:
            to_add[k] = line.model_copy(deep=True)
    return list(to_add.values()), list(to_complete.values()), already


def preview(
    data: DataDir, space_id: int, lines: list[Line], unreadable: list[Unreadable] | None = None
) -> Preview:
    conn = connect(data)
    try:
        get_space(conn, space_id)
        to_add, to_complete, already = _sort(conn, space_id, lines)
        return Preview(
            to_add=to_add, to_complete=to_complete, already=already, unreadable=unreadable or []
        )
    finally:
        conn.close()


def add(
    data: DataDir, space_id: int, lines: list[Line], unreadable: list[Unreadable] | None = None
) -> Added:
    """Adds the terms not yet there and completes those that are, all or nothing."""
    conn = connect(data)
    try:
        get_space(conn, space_id)
        created = now_iso()
        ids: list[int] = []
        with conn:
            # From the reading on: a spelling added meanwhile is never overwritten.
            conn.execute("BEGIN IMMEDIATE")
            to_add, to_complete, already = _sort(conn, space_id, lines)
            for line in to_add:
                variants = list(dict.fromkeys(line.variants))
                cursor = conn.execute(
                    "INSERT INTO glossary_entry (space_id, term, variants, created_at)"
                    " VALUES (?, ?, ?, ?)",
                    (space_id, line.term, json.dumps(variants, ensure_ascii=False), created),
                )
                assert cursor.lastrowid is not None
                ids.append(cursor.lastrowid)
            for found in to_complete:
                before = _entry(conn, found.id).variants
                _set_variants(conn, found.id, [*before, *found.variants])
            return Added(
                entries=[_entry(conn, i) for i in ids],
                completed=[
                    Completed(entry=_entry(conn, c.id), added=c.variants) for c in to_complete
                ],
                already=already,
                unreadable=unreadable or [],
            )
    finally:
        conn.close()


def undo_add(
    data: DataDir, space_id: int, added: list[GlossaryEntry], completed: list[Completed]
) -> None:
    """« Annuler » right after an addition: the terms and the wrong spellings it added go,
    all or none.

    Only the entries of one addition, each still as it was left; an entry changed since is
    the user's work and stays (P8): the undo is refused.
    """
    conn = connect(data)
    try:
        get_space(conn, space_id)
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            batches: set[str] = set()
            for given in (*added, *(c.entry for c in completed)):
                row = conn.execute(
                    "SELECT * FROM glossary_entry WHERE id = ? AND space_id = ?",
                    (given.id, space_id),
                ).fetchone()
                if row is None or entry_of(row) != given:
                    raise ConflictError(
                        "Ces termes ont changé depuis leur ajout : ils restent dans le glossaire."
                    )
                if given in added:
                    # shortcut: created_at is to the second, two additions within one second
                    # pass as one; each entry must still be as returned, so nothing changed
                    # is lost.
                    batches.add(row["created_at"])
            if len(batches) > 1:
                raise ConflictError("Ces termes ne viennent pas d'un même ajout.")
            # shortcut: the same undo sent again after retyping the very same spellings takes
            # them back; keep each addition on the server if that ever happens.
            for done in completed:
                kept = len(done.entry.variants) - len(done.added)
                if not done.added or done.entry.variants[kept:] != done.added or kept < 0:
                    raise ConflictError("Ces graphies ne viennent pas de cet ajout.")
                _set_variants(conn, done.entry.id, done.entry.variants[:kept])
            conn.executemany("DELETE FROM glossary_entry WHERE id = ?", [(g.id,) for g in added])
    finally:
        conn.close()

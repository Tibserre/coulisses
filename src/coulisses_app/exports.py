"""Export to a folder chosen once (spec §7.11, question Q7 decided 2026-10-07, ADR 0030).

The user picks a folder of the Mac (often one that Google Drive keeps in sync); « Exporter
vers le dossier » writes the session's Markdown file there. The application only writes a
file on the disk: it never sends anything anywhere (P1). An export never replaces a file
without the user saying so (P8).
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import subprocess
import sys
import threading
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

from coulisses_app import documents, summaries
from coulisses_app.paths import DataDir
from coulisses_app.spaces import NotFoundError, SpaceError
from coulisses_app.storage.db import connect

log = logging.getLogger(__name__)

FOLDER_KEY = "dossier_export"
PROMPT = '"Dossier où Coulisses dépose les exports"'


class ExportFolder(BaseModel):
    folder: str | None
    present: bool
    """The folder chosen is there and writable (a disk unplugged, a Drive logged out: no)."""


class FileExistsInFolderError(SpaceError):
    """A file of the same name is already in the folder: replaced only if asked."""


def _usable(path: Path) -> bool:
    return path.is_dir() and os.access(path, os.W_OK)


def get_folder(conn: sqlite3.Connection) -> ExportFolder:
    row = conn.execute("SELECT value FROM app_setting WHERE key = ?", (FOLDER_KEY,)).fetchone()
    if row is None:
        return ExportFolder(folder=None, present=False)
    folder = str(json.loads(row[0]))
    return ExportFolder(folder=folder, present=_usable(Path(folder)))


def set_folder(conn: sqlite3.Connection, folder: str | None) -> ExportFolder:
    with conn:
        if folder is None:
            conn.execute("DELETE FROM app_setting WHERE key = ?", (FOLDER_KEY,))
            return get_folder(conn)
        path = Path(folder).expanduser()
        if not path.is_dir():
            raise SpaceError("Ce dossier n'existe pas.")
        if not os.access(path, os.W_OK):
            raise SpaceError("Coulisses ne peut pas écrire dans ce dossier.")
        conn.execute(
            "INSERT INTO app_setting (key, value) VALUES (?, ?)"
            " ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            (FOLDER_KEY, json.dumps(str(path.resolve()))),
        )
    return get_folder(conn)


def choose_folder() -> str | None:
    """The Finder's own « choose a folder » window, on the user's Mac (the service runs
    there). None when the user cancels."""
    if sys.platform != "darwin":
        raise SpaceError("Le choix d'un dossier par le Finder n'existe que sur macOS.")
    try:
        result = subprocess.run(
            [
                "osascript",
                "-e",
                f"POSIX path of (choose folder with prompt {PROMPT})",
            ],
            capture_output=True,
            text=True,
            timeout=600,
        )
    except subprocess.TimeoutExpired as exc:
        raise SpaceError("Aucun dossier n'a été choisi en dix minutes : rien n'a changé.") from exc
    except OSError as exc:
        log.warning("choose folder: %s", exc)
        raise SpaceError("La fenêtre du Finder n'a pas pu s'ouvrir.") from exc
    if result.returncode != 0:
        if "-128" in result.stderr:  # « Annuler »
            return None
        # The raw message goes to the log; the user reads what happened.
        log.warning("choose folder: osascript said %s", result.stderr.strip())
        raise SpaceError("La fenêtre du Finder n'a pas pu s'ouvrir.")
    return result.stdout.strip() or None


Format = Literal["docx", "pdf", "md"]
Where = Literal["dossier", "ailleurs"]
SAVE_PROMPT = "Enregistrer l'export de la séance"

_written: set[str] = set()
"""The files the exports of this run of the service wrote: the only ones « Montrer dans le
Finder » opens."""
_written_lock = threading.Lock()


def export(
    data: DataDir,
    session_id: str,
    *,
    summary: bool,
    transcript: bool,
    generation_id: int | None,
    fmt: Format,
    where: Where,
    replace: bool,
) -> tuple[str | None, str | None]:
    """Write the session's export, in Word, PDF or Markdown, in the export folder or where
    the user says in macOS's « Enregistrer » window (ADR 0098). Returns the file written
    (None: the window was cancelled) and the summary in it (None: the transcript only)."""
    try:
        name, text, written = summaries.export_markdown(
            data, session_id, summary=summary, transcript=transcript, generation_id=generation_id
        )
    except KeyError as exc:
        raise NotFoundError("Séance introuvable.") from exc
    file_name = f"{Path(name).stem}.{fmt}".replace(":", "-")
    if where == "dossier":
        target = _in_folder(data) / file_name
    else:
        chosen = choose_file(file_name)
        if chosen is None:
            return None, None
        target = Path(chosen)
        if target.suffix.lower() == f".{fmt}":
            replace = True  # macOS's window asked already
        else:  # a name typed without it: macOS asked for another file than this one
            target = target.with_name(f"{target.name}.{fmt}")
    if target.exists() and not replace:
        raise FileExistsInFolderError(f"« {target.name} » est déjà là : remplacez-le ou non.")
    try:
        content = (
            text.encode("utf-8")
            if fmt == "md"
            else documents.word(text)
            if fmt == "docx"
            else documents.pdf(text)
        )
    except documents.DocumentError as exc:
        raise SpaceError(str(exc)) from exc
    _write(session_id, target, content)
    with _written_lock:
        _written.add(str(target))
    return str(target), written


def _in_folder(data: DataDir) -> Path:
    conn = connect(data)
    try:
        chosen = get_folder(conn)
    finally:
        conn.close()
    if chosen.folder is None:
        raise SpaceError("Aucun dossier d'export n'est choisi : choisissez-le dans les Réglages.")
    if not chosen.present:
        raise SpaceError(
            "Le dossier d'export est introuvable ou n'accepte pas d'écriture. Est-il sur un "
            "disque débranché, ou Google Drive est-il déconnecté ?"
        )
    return Path(chosen.folder)


def _write(session_id: str, target: Path, content: bytes) -> None:
    # Written beside, then put in place: a reader (Google Drive) never sees half a file.
    partial = target.with_name(f".{target.name}.coulisses")
    try:
        partial.write_bytes(content)
        partial.replace(target)
    except OSError as exc:
        try:
            partial.unlink(missing_ok=True)
        except OSError as left:  # the disk itself gone: said in the log, the cause kept
            log.warning("export: %s could not be removed: %s", partial, left)
        log.warning("export of %s to %s: %s", session_id, target, exc)
        raise SpaceError(
            f"Le fichier n'a pas pu être écrit ({exc.strerror or exc})."
            " Le disque est-il plein, ou Google Drive déconnecté ?"
        ) from exc


def choose_file(name: str) -> str | None:
    """macOS's own « Enregistrer » window, on the user's Mac (the service runs there), the
    name proposed; it asks itself before replacing a file. None when the user cancels."""
    if sys.platform != "darwin":
        raise SpaceError("La fenêtre « Enregistrer » n'existe que sur macOS.")
    asked = f'choose file name with prompt "{SAVE_PROMPT}" default name (item 1 of argv)'
    script = ["on run argv", f"POSIX path of ({asked})", "end run"]
    try:
        result = subprocess.run(
            ["osascript", *(a for line in script for a in ("-e", line)), name],
            capture_output=True,
            text=True,
            timeout=600,
        )
    except subprocess.TimeoutExpired as exc:
        raise SpaceError(
            "Aucun endroit n'a été choisi en dix minutes : rien n'a été écrit."
        ) from exc
    except OSError as exc:
        log.warning("choose file: %s", exc)
        raise SpaceError("La fenêtre « Enregistrer » n'a pas pu s'ouvrir.") from exc
    if result.returncode != 0:
        if "-128" in result.stderr:  # « Annuler »
            return None
        log.warning("choose file: osascript said %s", result.stderr.strip())
        raise SpaceError("La fenêtre « Enregistrer » n'a pas pu s'ouvrir.")
    return result.stdout.strip() or None


def show(path: str) -> None:
    """« Montrer dans le Finder »: only a file an export of this run wrote."""
    with _written_lock:
        known = path in _written
    if not known:
        raise NotFoundError("Ce fichier n'a pas été exporté par Coulisses.")
    if not Path(path).exists():
        raise SpaceError("Ce fichier n'est plus là : a-t-il été déplacé ou supprimé ?")
    try:
        subprocess.run(["open", "-R", path], check=True, capture_output=True, timeout=30)
    except (OSError, subprocess.SubprocessError) as exc:
        log.warning("show %s: %s", path, exc)
        raise SpaceError("Le Finder n'a pas pu s'ouvrir sur ce fichier.") from exc


def export_to_folder(
    data: DataDir,
    session_id: str,
    *,
    summary: bool,
    transcript: bool,
    generation_id: int | None,
    replace: bool,
) -> tuple[str, str | None]:
    """The Markdown file in the export folder (the route of before ADR 0098); returns its
    name and the summary written in it (none: the transcript only)."""
    path, written = export(
        data,
        session_id,
        summary=summary,
        transcript=transcript,
        generation_id=generation_id,
        fmt="md",
        where="dossier",
        replace=replace,
    )
    assert path is not None  # only « Enregistrer » can be cancelled
    return Path(path).name, written

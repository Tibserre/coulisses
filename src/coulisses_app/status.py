"""Where a session's processing stands, read from the database and the run folders, by the
rule of the engine's contract: a run with `provenance.json` is finished; with `spec.json`
only, it runs (`progress.json`, if any, says how far); silent for 15 minutes, it has
probably stopped."""

from __future__ import annotations

import logging
import sqlite3
import time
from functools import cache
from pathlib import Path
from typing import Any

from coulisses.api import ChainConfig, Progress, read_provenance
from pydantic import BaseModel

from coulisses_app.jobs import REDONE, ChainParams
from coulisses_app.paths import DataDir
from coulisses_app.processing import (
    STAGE_LABELS,
    STOPPED_CODES,
    error_summary,
    planned_stages,
    stopped_late,
)
from coulisses_app.storage.db import connect

log = logging.getLogger(__name__)

SILENCE_LIMIT_S = 15 * 60
_STOPPED_CODES = tuple(code.value for code in STOPPED_CODES)


class ProgressView(BaseModel):
    phase: str
    done: float
    total: float
    unit: str
    step: int | None = None
    """The phase's rank, from 1 (engine v1.13.0); each phase counts from zero."""
    steps: int | None = None
    """How many phases the stage has: it may grow while it runs, never shrink. Both absent
    from runs made before engine v1.13.0."""


class StageView(BaseModel):
    stage: str
    label: str
    state: str
    """pending (not started yet), running, stalled (silent for 15 min), succeeded, failed."""
    run_id: str | None = None
    progress: ProgressView | None = None
    started_at: str | None = None
    finished_at: str | None = None
    duration_s: float | None = None
    max_rss_bytes: int | None = None
    error: str | None = None
    error_code: str | None = None
    """The engine's closed list (`ErrorCode`, engine ADR 0021); None for an error of the
    application itself or a run closed before engine v1.3.0."""
    error_details: dict[str, Any] | None = None
    stopped: bool = False
    """Failed because it was stopped, not by an error: interrupted (the application closed)
    or cancelled at the user's request, even when the cancelling itself raised or a process
    of it outlived the stop (`HelpersStillRunning`, engine v1.13.2). A failure
    of an earlier attempt, still shown after « Reprendre », stays a failure (P8)."""
    folder_missing: bool = False
    provenance_unreadable: bool = False
    """Its provenance is damaged: the state is the database's, the rest is unknown."""
    stale: bool = False
    """The run of the version shown, which a rerun under way (or stopped) is making again
    (« périmée »): kept and still shown until the new version is complete."""


def _last_change(folder: Path) -> float | None:
    times = [
        p.stat().st_mtime for p in (folder / "spec.json", folder / "progress.json") if p.is_file()
    ]
    return max(times) if times else None


def _read_progress(folder: Path) -> ProgressView | None:
    path = folder / "progress.json"
    if not path.is_file():
        return None
    try:
        progress = Progress.model_validate_json(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        # Rewritten in one block at most once a second: a partial read is retried at the
        # next poll, nothing is lost.
        return None
    return ProgressView(
        phase=progress.phase,
        done=progress.done,
        total=progress.total,
        unit=progress.unit,
        step=progress.step,
        steps=progress.steps,
    )


@cache
def _log_unreadable(run_id: str, reason: str) -> None:
    """Once for each: the views are read again every few seconds."""
    log.error("provenance of run %s unreadable: %s", run_id, reason)


def stage_views(data: DataDir, chain: ChainConfig, session_id: str) -> list[StageView]:
    conn = connect(data)
    try:
        job = conn.execute(
            "SELECT id, state, params FROM job WHERE session_id = ? AND kind = 'chain'"
            " ORDER BY id DESC LIMIT 1",
            (session_id,),
        ).fetchone()
        redone: tuple[str, ...] = ()
        stopped_runs: set[str] = set()
        if job is not None:
            params = ChainParams.model_validate_json(job["params"])
            stopped_runs = set(params.stopped_runs)
            if job["state"] != "done":
                redone = REDONE[params.rerun] if params.rerun else ()
        views: list[StageView] = []
        for stage in planned_stages(chain):
            row = None
            # Under way or stopped: its own runs. Done: the version shown (another one may
            # have been shown again since).
            if job is not None and job["state"] != "done":
                row = conn.execute(
                    "SELECT * FROM run WHERE job_id = ? AND stage = ?"
                    " ORDER BY created_at DESC, rowid DESC LIMIT 1",
                    (job["id"], stage.value),
                ).fetchone()
            stale = False
            if row is None:
                row = conn.execute(
                    "SELECT r.* FROM active_run a JOIN run r ON r.id = a.run_id"
                    " WHERE a.session_id = ? AND a.stage = ?",
                    (session_id, stage.value),
                ).fetchone()
                stale = row is not None and stage.value in redone
            label = STAGE_LABELS.get(stage.value, stage.value)
            if row is None:
                views.append(StageView(stage=stage.value, label=label, state="pending"))
                continue
            view = _run_view(data, session_id, stage.value, label, row)
            view.stale = stale
            view.stopped = view.state == "failed" and (
                view.stopped or view.error_code in _STOPPED_CODES or row["id"] in stopped_runs
            )
            views.append(view)
        return views
    finally:
        conn.close()


def _run_view(
    data: DataDir, session_id: str, stage: str, label: str, row: sqlite3.Row
) -> StageView:
    folder = data.run_dir(session_id, row["id"])
    view = StageView(
        stage=stage,
        label=label,
        state=row["status"],
        run_id=row["id"],
        started_at=row["created_at"],
        finished_at=row["finished_at"],
        error=row["error_summary"],
    )
    if not folder.is_dir():
        # A run that never started has no folder; a finished one must have it (Finder?).
        view.folder_missing = row["status"] == "succeeded"
        return view
    try:
        prov = read_provenance(folder)
    except (OSError, ValueError) as exc:
        # One damaged file must not hide the whole list of sessions (P8: it is said).
        _log_unreadable(row["id"], str(exc))
        view.provenance_unreadable = True
        return view
    if prov is not None:
        view.state = prov.status
        view.duration_s = prov.duration_s
        view.max_rss_bytes = prov.max_rss_bytes or None
        view.error = error_summary(prov) or row["error_summary"]
        # Stopped, but a process of it outlived the stop (engine v1.13.2).
        view.stopped = stopped_late(prov)
        if prov.error is not None and prov.error.code is not None:
            view.error_code = prov.error.code.value
            view.error_details = dict(prov.error.details)
        return view
    if row["status"] in ("queued", "running"):
        view.state = "running"
        view.progress = _read_progress(folder)
        last = _last_change(folder)
        if last is not None and time.time() - last > SILENCE_LIMIT_S:
            view.state = "stalled"
    return view

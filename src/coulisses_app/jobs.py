"""The processing queue, persisted in SQLite (ADR 0002, 0018): jobs survive a restart."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from pydantic import BaseModel, Field

from coulisses_app.storage.db import ISO_FORMAT, now_iso

STOPPED = "Traitement arrêté à votre demande."
"""The error of a job the user stopped: failed, not by an error; resumed like a failure."""

WAIT_FOR_ATTENDEES_S = 120.0
"""How long an import in one gesture waits for the people present before its first
processing starts without them (ADR 0069)."""

DEFAULT_LANGUAGE = "fr"
"""The language of a session when none is chosen (ADR 0072); every other comes from the
engine (`languages`)."""


class MissingEnvironment(BaseModel):
    """An environment of the engine a stage of the chain runs in, not installed."""

    name: str
    label: str | None = None
    """What it is for, in French, as the engine says it."""
    announced_bytes: int | None = None
    """Its size on disk once installed, an order of magnitude the engine publishes (said
    « environ »); None when the engine does not give one."""


class WaitsFor(BaseModel):
    """What a processing in the queue waits for before it may start."""

    reason: Literal["model_missing", "language_unsupported"]
    """`model_missing`: something the chain needs is not on this Mac, a model of any of
    its stages (not only its language's) or an environment."""
    language: str
    label: str | None = None
    """None for a language the engine no longer handles."""
    missing_models: list[str] = []
    """Every model the chain lacks for this language, its language's and the others."""
    missing_environments: list[MissingEnvironment] = []
    altered_models: list[str] = []
    """Models on this Mac but damaged (files missing or changed): never downloaded over,
    removed first by the user (Réglages, Transcription), then downloaded again."""
    download_bytes: int = 0
    """Announced size of `missing_models`; the environments' is theirs (`announced_bytes`),
    an order of magnitude."""
    engine_update: bool = False
    """What is missing takes the place of a piece already here: the session waits for the
    update of its engine (ADR 0100), not for a language or a first install. It stays so
    until the engine lacks nothing but the language (an update may bring new pieces too).
    shortcut: kept by the job, so an import made between two pieces, the second replacing
    none, is asked at once; keep it by engine if an engine version ever brings such a piece
    (v1.16.0 does not)."""
    engine_incomplete: bool = Field(default=False, exclude=True)
    """Something other than its language's own model is missing. Only for `_seen_again`."""


Rerun = Literal["transcribe", "diarize", "all"]

REDONE: dict[str, tuple[str, ...]] = {
    "transcribe": ("transcribe", "align", "attribute"),
    "diarize": ("diarize", "attribute"),
    "all": ("transcribe", "align", "diarize", "attribute"),
}
"""The stages a rerun makes again; the others are those of the version it starts from."""


class ChainParams(BaseModel):
    """What a chain job was asked to do, fixed when claimed: before that, only
    `take_attendees` changes `attendees`, `set_language` its `language` and `set_profile`
    its `profile` (both with `waits_for_models`); `mix` is set when the job runs."""

    v: int = 1
    profile: str
    language: str = DEFAULT_LANGUAGE
    """The language the engine transcribes in (ADR 0072): the session's when queued, or the
    one chosen for a rerun. Jobs made before it were in French."""
    waits_for_models: WaitsFor | None = None
    """In the queue, not claimed while set: a model of its language is missing from this
    Mac, or the engine no longer handles the language. Cleared once they are there
    (`release`), or when its language changes."""
    attendees: int | None = None
    glossary: list[str] = []
    rerun: Rerun | None = None
    """None: the session's first processing. Otherwise the stage run again (with the stages
    after it) to make a new version (step 7 of the plan)."""
    reuse: dict[str, str] = {}
    """For a rerun: stage → run of the version it starts from, used as it is."""
    starts_at: str | None = None
    """A first processing waiting for the people present (an import in one gesture): not
    claimed before this time (UTC), unless started at once (`start_now`). Set as a time, it
    holds across a restart: past due, it starts with the service. While it waits for the
    update of its engine, nobody is asked who was there: the time runs again from the end
    of the update (`_seen_again`)."""
    stopped_at: str | None = None
    """When the user stopped it (« Arrêter »): its stages already made are kept, those
    running were cancelled by the engine (their runs stay as it closed them, P5)."""
    stopped_runs: list[str] = []
    """Runs cancelled at the user's request that raised an error on the way (the engine's
    cancelling refused by macOS): stopped, not failed, though their provenance may not say
    so. The ones the engine closed as Cancelled say it themselves."""
    mix: dict[str, Any] | None = None
    """When the engine heard the microphone mixed with the computer's sound (ADR 0032):
    what the mix was made of (`mixing.MixFacts`), set when the job runs. Kept here, it
    outlives the purge of the session's audio (P7)."""


class WriterWait(BaseModel):
    """Why a generation in the queue waits for the language model (Ollama is optional):
    not a failure, it is made once the model is there."""

    reason: Literal["ollama_absent", "no_model"]
    """`ollama_absent`: Ollama does not answer on this Mac (not installed, or not running);
    `no_model`: it answers, with no model installed."""


class GenerationParams(BaseModel):
    """A summary or the title to generate, with the model chosen when queued."""

    v: int = 1
    action_ref: str
    model: str
    waits_for_writer: WriterWait | None = None
    """In the queue, not claimed while set: no language model to write it with. Seen again
    regularly while some wait (`writer_waiting_jobs`), and at start."""


class Job(BaseModel):
    id: int
    session_id: str
    kind: str
    """chain (the engine's stages) or generation (a summary or the title)."""
    state: str
    params: ChainParams | GenerationParams
    error: str | None = None


def _in(seconds: float) -> str:
    return (datetime.now(UTC) + timedelta(seconds=seconds)).strftime(ISO_FORMAT)


def _seen_again(params: ChainParams, waits: WaitsFor | None) -> dict[str, Any]:
    """The changes to a job in the queue whose wait is seen again. The update of its engine
    is over: one that waits for the people present gives them their time from now."""
    before = params.waits_for_models
    updating = before is not None and before.engine_update
    if updating and waits is not None and waits.engine_incomplete:
        waits = waits.model_copy(update={"engine_update": True})
    changes: dict[str, Any] = {"waits_for_models": waits}
    still = waits is not None and waits.engine_update
    if updating and not still and params.starts_at is not None:
        changes["starts_at"] = _in(WAIT_FOR_ATTENDEES_S)
    return changes


def enqueue_chain(
    conn: sqlite3.Connection,
    session_id: str,
    *,
    profile: str,
    attendees: int | None,
    glossary: list[str] | None = None,
    wait_s: float | None = None,
    language: str = DEFAULT_LANGUAGE,
) -> int:
    """`wait_s`: the first processing waits that long for the people present."""
    starts_at = _in(wait_s) if wait_s is not None else None
    params = ChainParams(
        profile=profile,
        attendees=attendees,
        glossary=glossary or [],
        starts_at=starts_at,
        language=language,
    )
    cursor = conn.execute(
        "INSERT INTO job (session_id, kind, state, params, requested_at)"
        " VALUES (?, 'chain', 'queued', ?, ?)",
        (session_id, params.model_dump_json(), now_iso()),
    )
    assert cursor.lastrowid is not None
    return cursor.lastrowid


def enqueue_rerun(
    conn: sqlite3.Connection,
    session_id: str,
    *,
    profile: str,
    rerun: Rerun,
    reuse: dict[str, str],
    attendees: int | None,
    glossary: list[str],
    language: str,
) -> int:
    params = ChainParams(
        profile=profile,
        attendees=attendees,
        glossary=glossary,
        rerun=rerun,
        reuse=reuse,
        language=language,
    )
    cursor = conn.execute(
        "INSERT INTO job (session_id, kind, state, params, requested_at)"
        " VALUES (?, 'chain', 'queued', ?, ?)",
        (session_id, params.model_dump_json(), now_iso()),
    )
    assert cursor.lastrowid is not None
    return cursor.lastrowid


def enqueue_generation(
    conn: sqlite3.Connection, session_id: str, *, action_ref: str, model: str
) -> int:
    # Asked again while the same one waits for the language model: that one stays, alone,
    # with the model asked now (a choice made by hand is never lost).
    waiting = conn.execute(
        "SELECT id, params FROM job WHERE session_id = ? AND kind = 'generation'"
        " AND state = 'queued'"
        " AND json_extract(params, '$.action_ref') = ?"
        " AND json_extract(params, '$.waits_for_writer') IS NOT NULL ORDER BY id LIMIT 1",
        (session_id, action_ref),
    ).fetchone()
    if waiting is not None:
        kept = GenerationParams.model_validate_json(waiting["params"])
        conn.execute(
            "UPDATE job SET params = ? WHERE id = ?",
            (kept.model_copy(update={"model": model}).model_dump_json(), waiting["id"]),
        )
        return int(waiting["id"])
    params = GenerationParams(action_ref=action_ref, model=model)
    cursor = conn.execute(
        "INSERT INTO job (session_id, kind, state, params, requested_at)"
        " VALUES (?, 'generation', 'queued', ?, ?)",
        (session_id, params.model_dump_json(), now_iso()),
    )
    assert cursor.lastrowid is not None
    return cursor.lastrowid


def _job(row: sqlite3.Row) -> Job:
    raw = json.loads(row["params"])
    params: ChainParams | GenerationParams = (
        GenerationParams.model_validate(raw)
        if row["kind"] == "generation"
        else ChainParams.model_validate(raw)
    )
    return Job(
        id=row["id"],
        session_id=row["session_id"],
        kind=row["kind"],
        state=row["state"],
        params=params,
        error=row["error"],
    )


def claim_next(conn: sqlite3.Connection) -> Job | None:
    """Take the oldest queued job and mark it running, atomically. One waiting for the people
    present (`starts_at`) is left until its time, one waiting for a model of its language
    (`waits_for_models`) or for the language model (`waits_for_writer`) until it is there;
    the others go ahead of them."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT * FROM job WHERE state = 'queued'"
            " AND coalesce(json_extract(params, '$.starts_at'), '') <= ?"
            " AND json_extract(params, '$.waits_for_models') IS NULL"
            " AND json_extract(params, '$.waits_for_writer') IS NULL ORDER BY id LIMIT 1",
            (now_iso(),),
        ).fetchone()
        if row is None:
            return None
        conn.execute(
            "UPDATE job SET state = 'running', started_at = ?, finished_at = NULL, error = NULL"
            " WHERE id = ?",
            (now_iso(), row["id"]),
        )
    return _job(row)


def finish(conn: sqlite3.Connection, job_id: int, *, error: str | None) -> None:
    with conn:
        conn.execute(
            "UPDATE job SET state = ?, finished_at = ?, error = ? WHERE id = ?",
            ("failed" if error else "done", now_iso(), error, job_id),
        )


def requeue(conn: sqlite3.Connection, job_id: int, *, only_failed: bool = False) -> bool:
    """Put a job back in the queue: it resumes, reusing the runs that succeeded. Stopped by
    the user, it is no longer said so. What it waited for is seen again when claimed (a
    model installed meanwhile, ADR 0072). Returns whether it was put back (`only_failed`:
    not if it was resumed and claimed meanwhile)."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM job WHERE id = ?", (job_id,)).fetchone()
        if row is None or (only_failed and row["state"] != "failed"):
            return False
        params = _job(row).params
        if isinstance(params, ChainParams):
            changes = {**_seen_again(params, None), "stopped_at": None}
            params = params.model_copy(update=changes)
        conn.execute(
            "UPDATE job SET state = 'queued', finished_at = NULL, error = NULL, params = ?"
            " WHERE id = ?",
            (params.model_dump_json(), job_id),
        )
    return True


def begin(conn: sqlite3.Connection, job_id: int) -> None:
    """A processing really starts: it waits for nobody any more, even resumed later."""
    _update_params(conn, job_id, starts_at=None)


def record_stopped_run(conn: sqlite3.Connection, job_id: int, run_id: str) -> None:
    """A run of this job, cancelled at the user's request, raised an error on the way: it
    was stopped, not failed (`ChainParams.stopped_runs`)."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT params FROM job WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return
        params = ChainParams.model_validate_json(row["params"])
        params = params.model_copy(update={"stopped_runs": [*params.stopped_runs, run_id]})
        conn.execute("UPDATE job SET params = ? WHERE id = ?", (params.model_dump_json(), job_id))


def mark_stopped(conn: sqlite3.Connection, job_id: int, *, only_queued: bool = False) -> bool:
    """The user stopped this job: failed with `STOPPED`, and when (`stopped_at`). Returns
    whether it was marked (`only_queued`: not if it was claimed meanwhile)."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM job WHERE id = ?", (job_id,)).fetchone()
        if row is None or (only_queued and row["state"] != "queued"):
            return False
        job = _job(row)
        stamp = now_iso()
        params = (
            job.params.model_copy(update={"stopped_at": stamp})
            if isinstance(job.params, ChainParams)
            else job.params
        )
        conn.execute(
            "UPDATE job SET state = 'failed', finished_at = ?, error = ?, params = ? WHERE id = ?",
            (stamp, STOPPED, params.model_dump_json(), job_id),
        )
    return True


def record_mix(conn: sqlite3.Connection, job: Job, facts: dict[str, Any]) -> None:
    """What the engine is about to hear, when it is a mix: kept with the job (P7)."""
    _update_params(conn, job.id, mix=facts)


def _update_params(conn: sqlite3.Connection, job_id: int, **changes: Any) -> None:
    """Changes some of a chain job's params, read again under the lock: what another
    writer put there meanwhile (`stopped_runs`…) is kept."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT params FROM job WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return
        params = ChainParams.model_validate_json(row["params"]).model_copy(update=changes)
        conn.execute("UPDATE job SET params = ? WHERE id = ?", (params.model_dump_json(), job_id))


def resume_with_attendees(conn: sqlite3.Connection, job: Job, attendees: int) -> bool:
    """Resume a failed job asking for another minimum of voices, only after a diarization
    refused with `too_few_speakers` (checked by the caller). The former minimum stays in
    that run's provenance (`error.details.expected`): nothing is lost. Who was present is
    not changed: people can be present without speaking. Returns whether it was resumed
    (not if it was resumed and claimed meanwhile)."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT params FROM job WHERE id = ? AND state = 'failed'", (job.id,)
        ).fetchone()
        if row is None:
            return False
        params = ChainParams.model_validate_json(row["params"]).model_copy(
            update={"attendees": attendees, "waits_for_models": None}
        )
        conn.execute(
            "UPDATE job SET state = 'queued', finished_at = NULL, error = NULL, params = ?"
            " WHERE id = ?",
            (params.model_dump_json(), job.id),
        )
    return True


def take_attendees(conn: sqlite3.Connection, session_id: str, attendees: int | None) -> bool:
    """The people checked after a session was queued, before its processing began: its first
    processing takes them as its minimum of voices (P3). The engine diarizes from the start
    of the job, alongside the transcription: once it has begun, or for a rerun or a job
    resumed (its runs already made with the former minimum), nothing changes. Returns
    whether it was taken. Within the caller's transaction."""
    row = conn.execute(
        "SELECT * FROM job j WHERE session_id = ? AND kind = 'chain' AND state = 'queued'"
        " AND NOT EXISTS (SELECT 1 FROM run r WHERE r.job_id = j.id)"
        " ORDER BY id DESC LIMIT 1",
        (session_id,),
    ).fetchone()
    if row is None:
        return False
    job = _job(row)
    assert isinstance(job.params, ChainParams)
    if job.params.rerun is not None:
        return False
    params = job.params.model_copy(update={"attendees": attendees})
    conn.execute(
        "UPDATE job SET params = ? WHERE id = ? AND state = 'queued'",
        (params.model_dump_json(), job.id),
    )
    return True


def hold(conn: sqlite3.Connection, job_id: int, waits: WaitsFor) -> None:
    """A job claimed, whose language cannot be processed yet: back in the queue, before any
    stage ran, waiting for what is missing (ADR 0072). Not a failure."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT params FROM job WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return
        params = ChainParams.model_validate_json(row["params"]).model_copy(
            update={"waits_for_models": waits}
        )
        if conn.execute("SELECT 1 FROM run WHERE job_id = ?", (job_id,)).fetchone():
            # Begun by a version of the application that did not clear it (`begin`).
            params = params.model_copy(update={"starts_at": None})
        conn.execute(
            "UPDATE job SET state = 'queued', started_at = NULL, finished_at = NULL,"
            " error = NULL, params = ? WHERE id = ?",
            (params.model_dump_json(), job_id),
        )


def hold_generation(conn: sqlite3.Connection, job_id: int, waits: WriterWait) -> None:
    """A generation claimed with no language model to write it: back in the queue, waiting
    for it. Not a failure (Ollama is optional)."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT params FROM job WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return
        params = GenerationParams.model_validate_json(row["params"]).model_copy(
            update={"waits_for_writer": waits}
        )
        conn.execute(
            "UPDATE job SET state = 'queued', started_at = NULL, finished_at = NULL,"
            " error = NULL, params = ? WHERE id = ?",
            (params.model_dump_json(), job_id),
        )


def writer_waiting_jobs(conn: sqlite3.Connection) -> list[Job]:
    """The generations in the queue waiting for the language model."""
    return [
        _job(r)
        for r in conn.execute(
            "SELECT * FROM job WHERE state = 'queued' AND kind = 'generation'"
            " AND json_extract(params, '$.waits_for_writer') IS NOT NULL ORDER BY id"
        )
    ]


def set_writer_wait(
    conn: sqlite3.Connection, job_id: int, waits: WriterWait | None, *, model: str
) -> None:
    """What a generation in the queue waits for, seen again; None: it is claimed in its
    turn, with `model` (the one it was asked with, or the one now chosen for its writing
    when that one is not installed). One no longer in the queue is left as it is."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT params FROM job WHERE id = ? AND state = 'queued'", (job_id,)
        ).fetchone()
        if row is None:
            return
        params = GenerationParams.model_validate_json(row["params"]).model_copy(
            update={"waits_for_writer": waits, "model": model}
        )
        conn.execute("UPDATE job SET params = ? WHERE id = ?", (params.model_dump_json(), job_id))


def unforeseen_jobs(conn: sqlite3.Connection) -> list[Job]:
    """The processings in the queue that wait for the people present, not begun and not said
    to wait for anything else."""
    return [
        _job(r)
        for r in conn.execute(
            "SELECT * FROM job j WHERE state = 'queued' AND kind = 'chain'"
            " AND json_extract(params, '$.starts_at') IS NOT NULL"
            " AND json_extract(params, '$.waits_for_models') IS NULL"
            " AND NOT EXISTS (SELECT 1 FROM run r WHERE r.job_id = j.id) ORDER BY id"
        )
    ]


def waiting_jobs(conn: sqlite3.Connection) -> list[Job]:
    """The jobs in the queue waiting for a model, or for another language."""
    return [
        _job(r)
        for r in conn.execute(
            "SELECT * FROM job WHERE state = 'queued'"
            " AND json_extract(params, '$.waits_for_models') IS NOT NULL ORDER BY id"
        )
    ]


def set_waits(
    conn: sqlite3.Connection, job_id: int, waits: WaitsFor | None, *, language: str, profile: str
) -> None:
    """What a job in the queue waits for, seen again for `language` and `profile` (a model
    installed meanwhile); None: it waits no more, and is claimed in its turn. One of the two
    changed since it was seen: left as `set_language` or `set_profile` made it."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT params FROM job WHERE id = ? AND state = 'queued'", (job_id,)
        ).fetchone()
        if row is None:
            return
        params = ChainParams.model_validate_json(row["params"])
        if params.language != language or params.profile != profile:
            return
        params = params.model_copy(update=_seen_again(params, waits))
        conn.execute("UPDATE job SET params = ? WHERE id = ?", (params.model_dump_json(), job_id))


def first_text_pending(conn: sqlite3.Connection, session_id: str) -> Job | Literal[False] | None:
    """Whether the session's language may still change (ADR 0072): False once its text is
    made (a version shown, a rerun asked, its first processing running, or a transcription
    of it succeeded). Otherwise its first processing, whose language changes with it, or
    None when it has none yet (a recording)."""
    if conn.execute(
        "SELECT 1 FROM active_run WHERE session_id = ? AND stage = 'attribute'", (session_id,)
    ).fetchone():
        return False
    row = conn.execute(
        "SELECT * FROM job WHERE session_id = ? AND kind = 'chain' ORDER BY id DESC LIMIT 1",
        (session_id,),
    ).fetchone()
    if row is None:
        return None
    job = _job(row)
    assert isinstance(job.params, ChainParams)
    if job.params.rerun is not None or job.state in ("running", "done"):
        return False
    if conn.execute(
        "SELECT 1 FROM run WHERE job_id = ? AND stage = 'transcribe' AND status = 'succeeded'",
        (job.id,),
    ).fetchone():
        return False
    return job


def engine_pending(conn: sqlite3.Connection, session_id: str) -> Job | Literal[False] | None:
    """Whether the session's engine may still change (ADR 0100): False once its processing
    runs or made a stage, even if it stopped since (its runs are never mixed with another
    engine's), or for a rerun. Otherwise its first processing, whose engine changes with it,
    or None when it has none yet (a recording)."""
    job = latest_job(conn, session_id)
    if job is None:
        return None
    assert isinstance(job.params, ChainParams)
    if job.state not in ("queued", "failed") or job.params.rerun is not None:
        return False
    if conn.execute("SELECT 1 FROM run WHERE job_id = ?", (job.id,)).fetchone():
        return False
    return job


def set_profile(conn: sqlite3.Connection, job: Job, profile: str) -> None:
    """The first processing, with no stage made, now with this engine: what it waited for is
    seen again when claimed. Within the caller's transaction."""
    assert isinstance(job.params, ChainParams)
    params = job.params.model_copy(update={**_seen_again(job.params, None), "profile": profile})
    conn.execute(
        "UPDATE job SET params = ? WHERE id = ? AND state IN ('queued', 'failed')",
        (params.model_dump_json(), job.id),
    )


def set_language(conn: sqlite3.Connection, job: Job, language: str) -> None:
    """The first processing, not yet started on its text, now in this language: what it
    waited for is seen again when claimed. Within the caller's transaction."""
    assert isinstance(job.params, ChainParams)
    params = job.params.model_copy(update={**_seen_again(job.params, None), "language": language})
    conn.execute(
        "UPDATE job SET params = ? WHERE id = ? AND state IN ('queued', 'failed')",
        (params.model_dump_json(), job.id),
    )


def start_now(conn: sqlite3.Connection, session_id: str) -> bool:
    """The first processing waiting for the people present starts now: they are checked, or
    the user goes on without them. Returns whether one was waiting."""
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT * FROM job WHERE session_id = ? AND kind = 'chain' AND state = 'queued'"
            " AND json_extract(params, '$.starts_at') IS NOT NULL",
            (session_id,),
        ).fetchone()
        if row is None:
            return False
        job = _job(row)
        assert isinstance(job.params, ChainParams)
        params = job.params.model_copy(update={"starts_at": None})
        conn.execute("UPDATE job SET params = ? WHERE id = ?", (params.model_dump_json(), job.id))
    return True


def latest_job(conn: sqlite3.Connection, session_id: str, kind: str = "chain") -> Job | None:
    row = conn.execute(
        "SELECT * FROM job WHERE session_id = ? AND kind = ? ORDER BY id DESC LIMIT 1",
        (session_id, kind),
    ).fetchone()
    return _job(row) if row else None


def latest_mix(conn: sqlite3.Connection, session_id: str) -> dict[str, Any] | None:
    """What the latest mix the engine heard was made of, from the jobs that used one."""
    for row in conn.execute(
        "SELECT * FROM job WHERE session_id = ? AND kind = 'chain' ORDER BY id DESC",
        (session_id,),
    ):
        job = _job(row)
        if isinstance(job.params, ChainParams) and job.params.mix is not None:
            return job.params.mix
    return None


def generation_jobs(conn: sqlite3.Connection, session_id: str) -> list[Job]:
    """The session's generations still waiting or running, and the failed ones not asked
    again since (a failure followed by a new request for the same summary is history: its
    run keeps its error)."""
    found = [
        _job(r)
        for r in conn.execute(
            "SELECT * FROM job WHERE session_id = ? AND kind = 'generation' ORDER BY id",
            (session_id,),
        )
    ]
    shown: list[Job] = []
    for job in found:
        if job.state == "done" or not isinstance(job.params, GenerationParams):
            continue
        ref = job.params.action_ref
        asked_again = any(
            later.id > job.id
            and isinstance(later.params, GenerationParams)
            and later.params.action_ref == ref
            for later in found
        )
        if job.state == "failed" and asked_again:
            continue
        shown.append(job)
    return shown


def running_jobs(conn: sqlite3.Connection) -> list[Job]:
    return [_job(r) for r in conn.execute("SELECT * FROM job WHERE state = 'running'")]

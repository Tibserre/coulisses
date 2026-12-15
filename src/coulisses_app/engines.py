"""One or two engines (ADR 0100). What the interface calls « un moteur » is a product profile
of the engine (`product_profiles`): its names, models and figures are the engine's, none is
written here (P6). Installing downloads only when asked (P1); removing goes through the engine,
and takes only what no other engine needs."""

from __future__ import annotations

import json
import sqlite3
from typing import Literal

from coulisses.api import ErrorCode, MissingPiece, ProductProfile, Readiness
from pydantic import BaseModel

from coulisses_app import jobs
from coulisses_app.engine_models import EngineModels, Kind, ModelAction
from coulisses_app.paths import DataDir
from coulisses_app.processing_times import pace
from coulisses_app.spaces import ConflictError, NotFoundError, SpaceError
from coulisses_app.storage.db import now_iso

DEFAULT_KEY = "moteur"
SEEN_KEY = "engine_update_seen:"


class Replaced(BaseModel):
    name: str
    """A model's key, or an environment's folder: what the update leaves unused."""
    size_bytes: int | None
    """Measured on disk; None when the inventory does not know it."""


class EngineView(BaseModel):
    profile: str
    label: str
    summary: str
    minutes_per_audio_hour: float
    """Learned on this Mac from its first processings (`pace`), as the time left counts them;
    the engine's published order of magnitude until each stage has a history."""
    minutes_measured: bool
    """`minutes_per_audio_hour` is learned on this Mac, not the engine's figure."""
    default: bool
    """The one a session takes when none is chosen for it."""
    state: Literal["installed", "to_install", "update"]
    """As the engine says it (`ready`, `update`), never guessed; an engine whose own pieces are
    not here is « to install », even when a piece it shares is to update."""
    ready: bool
    """It can process now. False with `update`: its sessions wait for the update."""
    missing: list[MissingPiece]
    download_bytes: int
    """What is missing or of an old revision, as announced by the engine."""
    freed_bytes: int | None
    """What removing the pieces replaced, damaged or of an old revision gives back, measured;
    None when one of them could not be. `download_bytes` less it is the room taken in the end,
    not the free room needed: an old piece is still here while the new one downloads."""
    waiting_sessions: int
    """Sessions in the queue that wait for one of the pieces missing here, so for the update
    with `update`; not those that only lack a language other than French."""
    outdated: list[str]
    replaced: list[Replaced]
    update_since: str | None
    """When this Mac first saw the update to make (UTC)."""
    own_bytes: int
    """What it takes, or would take, beyond the other engine."""
    removable: bool
    """False for the base, whose pieces the other engine needs too, and when not installed."""


class Installing(BaseModel):
    started: list[ModelAction]
    to_replace: list[str]
    """Models here but damaged or of an old revision: the engine downloads one only where
    there is none, so each is replaced apart (`EngineModels.replace`), by the user. Until
    then the engine stays to repair or to update."""


class Removed(BaseModel):
    engines: list[EngineView]
    kept_environments: list[str]
    """Environments only it used, which the engine refuses to remove: said (P8)."""


def _setting(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM app_setting WHERE key = ?", (key,)).fetchone()
    return json.loads(row[0]) if row else None


def _set(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO app_setting (key, value) VALUES (?, ?)"
        " ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        (key, json.dumps(value)),
    )


def default(conn: sqlite3.Connection, shipped: str) -> str:
    """The engine chosen in the Réglages, else the one shipped as the default."""
    return _setting(conn, DEFAULT_KEY) or shipped


def check(store: EngineModels, name: str) -> ProductProfile:
    for product in store.products():
        if product.name == name:
            return product
    raise NotFoundError("Ce moteur n'existe pas.")


def set_default(conn: sqlite3.Connection, store: EngineModels, name: str) -> None:
    product = check(store, name)
    # Read first: a piece that ends meanwhile is then no longer missing.
    running = {a.name for a in store.actions() if a.state == "running"}
    found = store.ready(name)
    installed = _here(store, product, found) and (found.ready or found.update)
    # All of what it lacks on its way counts: at the first launch nothing is ready yet, and
    # the sessions wait for it, as for anything missing.
    missing = {p.model or p.environment for p in found.missing}
    if not installed and not (missing and missing <= running):
        raise ConflictError("Ce moteur n'est pas installé : installez-le d'abord.")
    with conn:
        _set(conn, DEFAULT_KEY, name)


def _own(store: EngineModels, product: ProductProfile) -> tuple[set[str], set[str]]:
    """The models and environments no other engine needs."""
    others = [p for p in store.products() if p.name != product.name]
    return (
        set(product.models) - {m for p in others for m in p.models},
        set(product.environments) - {e for p in others for e in p.environments},
    )


def _here(store: EngineModels, product: ProductProfile, readiness: Readiness) -> bool:
    """Whether this engine was installed: none of its own models is missing without taking
    the place of an older one (the engine's `update` also looks at the shared ones)."""
    own, _ = _own(store, product)
    return not any(
        p.model in own and p.code != ErrorCode.MODEL_ALTERED and p.replaces is None
        for p in readiness.missing
    )


def _waiting(conn: sqlite3.Connection, name: str, pieces: set[str]) -> int:
    count = 0
    for row in conn.execute(
        "SELECT params FROM job WHERE kind = 'chain' AND state = 'queued'"
        " AND json_extract(params, '$.profile') = ?"
        " AND json_extract(params, '$.waits_for_models') IS NOT NULL",
        (name,),
    ):
        waits = jobs.ChainParams.model_validate_json(row["params"]).waits_for_models
        assert waits is not None
        lacking = {*waits.missing_models, *waits.altered_models}
        lacking |= {e.name for e in waits.missing_environments}
        count += bool(lacking & pieces)
    return count


def _minutes(data: DataDir, product: ProductProfile) -> float | None:
    learned = pace(data, rerun=False, profile=product.name)
    if not {"transcribe", "align", "diarize", "attribute"} <= learned.keys():
        return None
    # Text and voices run side by side, then the join: as the time left counts it.
    both = max(learned["transcribe"] + learned["align"], learned["diarize"])
    return round(both + learned["attribute"], 1)


def view(
    conn: sqlite3.Connection, store: EngineModels, shipped: str, data: DataDir
) -> list[EngineView]:
    """Measures the sizes on disk (about a second), like the models' section."""
    chosen = default(conn, shipped)
    inventory = store.inventory()
    models = {m.key: m.size_bytes for m in inventory.models}
    announced = {m.key: m.announced_bytes for m in store.catalog().models}
    current = {e.name: e.size_bytes for e in inventory.environments if e.current}
    by_folder = {e.path.name: e.size_bytes for e in inventory.environments}
    found: list[EngineView] = []
    for product in store.products():
        readiness = store.ready(product.name)
        pieces = {p.model or p.environment or p.message: p for p in readiness.missing}
        own_models, own_environments = _own(store, product)
        update = readiness.update and _here(store, product, readiness)
        missing_sizes = {
            name: p.announced_bytes or announced.get(name, 0) for name, p in pieces.items()
        }
        replaced = sorted({p.replaces for p in pieces.values() if p.replaces is not None})
        redone = set(to_replace(readiness))
        freed = [models.get(r, by_folder.get(r)) for r in {*replaced, *redone}]
        key = SEEN_KEY + product.name
        learned = _minutes(data, product)
        since = _setting(conn, key)
        if update and since is None:
            since = now_iso()
            with conn:
                _set(conn, key, since)
        elif not update and since is not None:
            since = None
            with conn:
                conn.execute("DELETE FROM app_setting WHERE key = ?", (key,))
        found.append(
            EngineView(
                profile=product.name,
                label=product.presentation.label,
                summary=product.presentation.summary,
                minutes_per_audio_hour=product.presentation.minutes_per_audio_hour
                if learned is None
                else learned,
                minutes_measured=learned is not None,
                default=product.name == chosen,
                state="update" if update else "installed" if readiness.ready else "to_install",
                ready=readiness.ready,
                missing=list(readiness.missing),
                download_bytes=sum(missing_sizes.values())
                + sum(announced.get(m, 0) for m in redone - missing_sizes.keys()),
                freed_bytes=None if None in freed else sum(b for b in freed if b is not None),
                waiting_sessions=_waiting(conn, product.name, set(pieces)),
                outdated=list(readiness.outdated),
                replaced=[
                    Replaced(name=r, size_bytes=models.get(r, by_folder.get(r))) for r in replaced
                ],
                update_since=since,
                own_bytes=sum(models.get(m, announced.get(m, 0)) for m in own_models)
                + sum(current.get(e) or missing_sizes.get(e, 0) for e in own_environments),
                removable=bool(own_models & models.keys()),
            )
        )
    return found


def to_replace(found: Readiness) -> list[str]:
    """The models on disk that are damaged or of an old revision."""
    altered = [p.model for p in found.missing if p.code == ErrorCode.MODEL_ALTERED and p.model]
    return list(dict.fromkeys([*found.outdated, *altered]))


def install(store: EngineModels, name: str) -> Installing:
    """Everything it lacks, downloaded in the background: asked by the user only (P1)."""
    check(store, name)
    readiness = store.ready(name)
    running = {(a.kind, a.name) for a in store.actions() if a.state == "running"}
    pieces: list[tuple[Kind, str]] = []
    for piece in readiness.missing:
        if piece.code == ErrorCode.MODEL_ALTERED:
            continue  # said in `to_replace`
        if piece.model is not None:
            pieces.append(("model", piece.model))
        elif piece.environment is not None:
            pieces.append(("environment", piece.environment))
    # Several stages may lack the same piece: asked once.
    return Installing(
        started=[store.start(*key) for key in dict.fromkeys(pieces) if key not in running],
        to_replace=to_replace(readiness),
    )


_LATEST = (
    "(SELECT {} FROM job j WHERE j.session_id = s.id AND j.kind = 'chain'"
    " ORDER BY j.id DESC LIMIT 1)"
)


def _refuse_while_needed(conn: sqlite3.Connection, name: str) -> None:
    """A session that still has to be processed by this engine keeps it here (409), said with
    what to do: a recording or a first processing not taken yet (its engine may change), one
    taken, stopped or failed (its engine no longer changes), or a rerun."""
    free: list[str] = []
    stopped: list[str] = []
    busy: list[str] = []
    for r in conn.execute(
        "SELECT s.id, s.title, s.recorded_at,"
        f" {_LATEST.format('j.state')} AS state"
        " FROM session s"
        " JOIN audio_source a ON a.session_id = s.id AND a.source_id = s.reference_source_id"
        " WHERE s.audio_removed_at IS NULL"
        f" AND coalesce({_LATEST.format("json_extract(j.params, '$.profile')")}, s.profile) = ?"
        " AND (a.capture_state = 'recording' OR coalesce(a.duration_s, 0) > 0)"
        " ORDER BY s.recorded_at",
        (name,),
    ).fetchall():
        said = f"« {r['title']} »" if r["title"] else f"celle du {r['recorded_at'][:10]}"
        if r["state"] == "done":
            continue
        if jobs.engine_pending(conn, r["id"]) is not False:
            free.append(said)
        elif r["state"] in ("queued", "running"):
            busy.append(said)
        elif not conn.execute(
            "SELECT 1 FROM active_run WHERE session_id = ? AND stage = 'attribute'", (r["id"],)
        ).fetchone():
            stopped.append(said)
    reasons: list[str] = []
    if free:
        reasons.append(
            f"Des séances pas encore traitées l'ont choisi ({', '.join(free)}) : "
            "changez d'abord leur moteur."
        )
    if busy:
        reasons.append(
            f"Il a un traitement commencé ou demandé ({', '.join(busy)}) : "
            "attendez sa fin, ou arrêtez-le."
        )
    if stopped:
        reasons.append(
            f"Il a un traitement inachevé ({', '.join(stopped)}) : "
            "reprenez-le, ou supprimez la séance."
        )
    if reasons:
        raise ConflictError(" ".join(["Ce moteur sert encore.", *reasons]))


def remove(
    conn: sqlite3.Connection, store: EngineModels, name: str, shipped: str, data: DataDir
) -> Removed:
    product = check(store, name)
    own_models, own_environments = _own(store, product)
    if not own_models:
        raise ConflictError("Ce moteur est la base de l'autre : il ne se retire pas.")
    others = {p.name: store.ready(p.name) for p in store.products() if p.name != name}
    remaining = [other for other, found in others.items() if found.ready]
    if not remaining:
        raise ConflictError(
            "Mettez d'abord à jour l'autre moteur : sans lui, plus rien ne se traiterait."
            if any(found.update for found in others.values())
            else "C'est le seul moteur prêt sur ce Mac : il ne se retire pas."
        )
    inventory = store.inventory()  # about a second: before looking at the sessions
    installed = sorted({m.key for m in inventory.models} & own_models)
    if not installed:
        raise ConflictError("Ce moteur n'est pas installé.")
    # Seen and changed in one write transaction: a session queued from here takes the engine
    # that stays. One that chooses this engine from here is as one that does once it is removed.
    conn.execute("BEGIN IMMEDIATE")
    try:
        _refuse_while_needed(conn, name)
        was_default = default(conn, shipped) == name
        if was_default:
            _set(conn, DEFAULT_KEY, remaining[0])
        conn.commit()
    finally:
        conn.rollback()  # nothing left open after a refusal (no effect after the commit)
    for done, key in enumerate(installed):
        try:
            store.remove(key)
        except SpaceError:
            if was_default and done == 0:  # nothing removed: the choice stays as it was
                with conn:
                    _set(conn, DEFAULT_KEY, name)
            raise
    kept: list[str] = []
    for environment in inventory.environments:
        if environment.name in own_environments and environment.installed:
            try:
                store.remove_environment(str(environment.path))
            except SpaceError:  # logged there; the engine keeps the one of its version
                kept.append(environment.label or environment.name)
    return Removed(engines=view(conn, store, shipped, data), kept_environments=kept)

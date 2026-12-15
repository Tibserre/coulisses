"""One or two engines (ADR 0100): the engine of a session, the default one, what is installed,
installed or removed, and an update to make. The engine's functions are stood in for."""

from __future__ import annotations

import sqlite3
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from coulisses.api import (
    DEFAULT_PROFILE,
    Catalog,
    CatalogModel,
    ChainConfig,
    EnvironmentInfo,
    ErrorCode,
    InstalledModelInfo,
    Inventory,
    MissingPiece,
    ModelActionCode,
    ModelActionError,
    Presentation,
    ProductProfile,
    Readiness,
    StageName,
    load_profile,
    product_profiles,
    profile_path,
)
from fastapi.testclient import TestClient

from coulisses_app import jobs, languages, processing_times
from coulisses_app.api import create_app
from coulisses_app.engine_models import EngineModels
from coulisses_app.paths import DataDir
from coulisses_app.processing import Processor, planned_stages
from coulisses_app.spaces import ConflictError
from coulisses_app.storage.db import ISO_FORMAT, connect

from .conftest import FAKE_CHAIN, FakeLanguages, local_client
from .test_import_attend import claim, import_

SIZES = {"commun": 3000, "propre": 1000, "ancien": 2000}
PRODUCTS = tuple(
    ProductProfile(
        name=name,
        default=name == "precis",
        presentation=Presentation.model_validate(
            {
                "label": label,
                "summary": "Une phrase.",
                "minutes_per_audio_hour": m,
                "strengths": [{"label": "En visio", "score": 3}] if name == "rapide" else [],
            }
        ),
        models=models,
        environments=environments,
    )
    for name, label, m, models, environments in (
        ("precis", "Précis", 6, ("commun", "propre"), ("base", "a-part")),
        ("rapide", "Rapide", 2.7, ("commun",), ("base",)),
    )
)


class Store:
    """The models on a pretend Mac."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.models = {"commun", "propre"}
        self.outdated: tuple[str, ...] = ()
        self.fetched: list[str] = []
        self.in_use = False
        self.in_catalog = True
        self.without_tools = False
        self.go_on = threading.Event()
        self.go_on.set()
        self.altered: set[str] = set()

    def readiness(self, profile: str, root: Path | None = None) -> Readiness:
        product = next(p for p in PRODUCTS if p.name == profile)
        missing = tuple(
            MissingPiece(
                code=ErrorCode.MODEL_ALTERED if key in self.altered else ErrorCode.MODEL_MISSING,
                stage=stage,
                model=key,
                announced_bytes=SIZES[key],
                message="absent",
                replaces="ancien" if key == "commun" and "ancien" in self.models else None,
            )
            for key in product.models
            if key not in self.models or key in self.altered
            for stage in (StageName.TRANSCRIBE, StageName.DIARIZE)
        )
        if self.without_tools:
            missing += (
                MissingPiece(
                    code=ErrorCode.ENVIRONMENT_MISSING,
                    stage=StageName.TRANSCRIBE,
                    environment="base",
                    message="absent",
                ),
            )
        return Readiness(
            profile=profile,
            ready=not missing,
            missing=missing,
            outdated=self.outdated,
            # As the engine says it (v1.17.0): never an update for an engine never here.
            update=(bool(self.outdated) or any(m.replaces for m in missing))
            and not any(
                m.replaces is None and m.code != ErrorCode.MODEL_ALTERED and m.model
                for m in missing
            ),
        )

    def inventory(self, root: Path | None = None) -> Inventory:
        return Inventory(
            models_dir=self.root,
            envs_dir=self.root,
            models=tuple(
                InstalledModelInfo(
                    key=k,
                    state="altered" if k in self.altered else "intact",
                    in_catalog=self.in_catalog,
                    outdated=k in self.outdated,
                    size_bytes=SIZES[k],
                )
                for k in sorted(self.models)
            ),
            partial_downloads=(),
            environments=tuple(
                EnvironmentInfo(
                    name=name,
                    label=f"Outils {name}",
                    path=self.root / f"{name}-1",
                    current=True,
                    installed=True,
                    size_bytes=100,
                )
                for name in ("base", "a-part")
            ),
            total_bytes=0,
        )

    def catalog(self) -> Catalog:
        return Catalog(
            models=tuple(
                CatalogModel(
                    key=key,
                    stage=StageName.DIARIZE,
                    role="",
                    description="",
                    announced_bytes=size,
                    repo="x/y",
                    revision="r",
                    licence="MIT",
                )
                for key, size in SIZES.items()
            )
        )

    def fetch(self, key: str, **_: Any) -> None:
        self.fetched.append(key)
        assert self.go_on.wait(5)
        self.models.add(key)
        self.altered.discard(key)

    def discard(self, key: str, root: Path | None = None) -> None:
        if self.in_use:
            raise ModelActionError(ModelActionCode.IN_USE, "utilisé", model=key)
        self.models.remove(key)

    def discard_environment(self, path: str | Path) -> None:
        raise ModelActionError(ModelActionCode.CURRENT_ENVIRONMENT, "celui de cette version")


@pytest.fixture
def store(tmp_path: Path) -> Store:
    return Store(tmp_path)


@pytest.fixture
def client(data: DataDir, store: Store) -> TestClient:
    models = EngineModels(
        "precis",
        read_catalog=store.catalog,
        read_installed=store.inventory,
        read_readiness=store.readiness,
        read_products=lambda: PRODUCTS,
        fetch=store.fetch,
        discard=store.discard,
        discard_environment=store.discard_environment,
    )
    return local_client(
        create_app(
            data, FAKE_CHAIN, profile="precis", processor=None, web_dir=None, engine_store=models
        )
    )


def engines(client: TestClient) -> dict[str, Any]:
    response = client.get("/api/moteurs")
    assert response.status_code == 200, response.text
    return {e["profile"]: e for e in response.json()}


def session(client: TestClient, session_id: str) -> dict[str, Any]:
    return client.get(f"/api/seances/{session_id}").json()["session"]


def choose(client: TestClient, session_id: str, engine: str) -> int:
    return client.put(f"/api/seances/{session_id}/moteur", json={"moteur": engine}).status_code


def with_db(data: DataDir, do: Callable[[sqlite3.Connection], Any]) -> Any:
    conn = connect(data)
    try:
        with conn:
            return do(conn)
    finally:
        conn.close()


def test_the_real_engines_run_the_same_stages() -> None:
    """The page's stages are read with one chain, whatever the session's engine."""
    stages = {
        tuple(planned_stages(ChainConfig.from_profile(load_profile(profile_path(p.name)))))
        for p in product_profiles()
    }
    assert len(product_profiles()) == 2 and len(stages) == 1
    assert product_profiles()[0].name == DEFAULT_PROFILE


def test_both_installed_only_the_one_with_its_own_pieces_is_removable(client: TestClient) -> None:
    found = engines(client)
    assert [found[p]["state"] for p in ("precis", "rapide")] == ["installed", "installed"]
    assert found["precis"]["default"] and not found["rapide"]["default"]
    assert (found["precis"]["own_bytes"], found["rapide"]["own_bytes"]) == (1100, 0)
    assert found["precis"]["removable"] and not found["rapide"]["removable"]
    assert client.post("/api/moteurs/rapide/retirer").status_code == 409


def test_the_default_engine_is_taken_by_the_next_sessions(
    client: TestClient, recording: Path
) -> None:
    first = import_(client, recording)
    assert client.put("/api/reglages/moteur", json={"moteur": "rapide"}).status_code == 200
    assert engines(client)["rapide"]["default"]
    assert session(client, first)["profile"] == "precis"  # already queued: as it was asked
    assert session(client, import_(client, recording))["profile"] == "rapide"
    assert client.put("/api/reglages/moteur", json={"moteur": "autre"}).status_code == 404


def test_an_engine_all_on_its_way_may_be_the_default(client: TestClient, store: Store) -> None:
    """The first launch: nothing is ready yet when the user chooses."""
    store.models.clear()

    def choose_default(engine: str) -> int:
        return client.put("/api/reglages/moteur", json={"moteur": engine}).status_code

    assert choose_default("rapide") == 409
    store.go_on.clear()
    try:
        assert client.post("/api/moteurs/rapide/installer").status_code == 202
        store.without_tools = True
        assert choose_default("rapide") == 409  # nobody asked for the rest
        store.without_tools = False
        assert choose_default("rapide") == 200
        assert engines(client)["rapide"]["default"]
        assert choose_default("precis") == 409  # one of its pieces only
        assert client.post("/api/moteurs/precis/installer").status_code == 202
        assert choose_default("precis") == 200
    finally:
        store.go_on.set()


def test_a_sessions_engine_changes_until_its_processing_is_taken(
    client: TestClient, data: DataDir, recording: Path
) -> None:
    session_id = import_(client, recording)
    assert session(client, session_id)["profile_editable"]
    assert choose(client, session_id, "rapide") == 200
    assert choose(client, session_id, "autre") == 404
    job = claim(data)
    assert job is not None and isinstance(job.params, jobs.ChainParams)
    assert job.params.profile == "rapide"
    assert choose(client, session_id, "precis") == 409
    assert not session(client, session_id)["profile_editable"]
    assert session(client, session_id)["profile"] == "rapide"
    with_db(data, lambda conn: jobs.finish(conn, job.id, error="échec"))
    assert choose(client, session_id, "precis") == 200  # failed before any stage: nothing to mix


def test_an_engine_chosen_before_any_processing_is_kept(
    client: TestClient, data: DataDir, recording: Path
) -> None:
    session_id = import_(client, recording)
    with_db(data, lambda conn: conn.execute("DELETE FROM job"))  # as a recording just stopped
    assert session(client, session_id)["profile"] is None
    assert choose(client, session_id, "rapide") == 200
    assert client.post(f"/api/seances/{session_id}/traiter").status_code == 202
    job = claim(data)
    assert job is not None and isinstance(job.params, jobs.ChainParams)
    assert job.params.profile == "rapide"


def test_a_job_seen_for_another_engine_keeps_what_it_waits_for(
    client: TestClient, data: DataDir, recording: Path
) -> None:
    import_(client, recording)
    waits = jobs.WaitsFor(reason="model_missing", language="fr")

    def see(conn: sqlite3.Connection) -> None:
        jobs.set_waits(conn, 1, waits, language="fr", profile="rapide")

    with_db(data, see)
    assert claim(data) is not None  # seen for an engine it no longer has: ignored


def test_each_job_runs_the_chain_of_its_engine_and_each_learns_its_pace(
    client: TestClient, data: DataDir, recording: Path
) -> None:
    session_id = import_(client, recording)
    choose(client, session_id, "rapide")
    asked: list[str] = []

    def chain_for(profile: str) -> ChainConfig:
        asked.append(profile)
        return FAKE_CHAIN

    job = claim(data)
    assert job is not None
    assert Processor(data, FAKE_CHAIN, chain_for=chain_for).run_job(job).error is None
    assert asked == ["rapide"]
    # Long enough to teach (`LEARNED_FROM_S`).
    with_db(data, lambda conn: conn.execute("UPDATE audio_source SET duration_s = 3600"))
    assert processing_times.pace(data, rerun=False, profile="rapide")
    assert processing_times.pace(data, rerun=False, profile="precis") == {}
    # Réglages: the one learned as the time left counts it, the other the engine's figure.
    learned = processing_times.pace(data, rerun=False, profile="rapide")
    engines_seen = client.get("/api/moteurs").json()
    shown = {e["profile"]: e["minutes_per_audio_hour"] for e in engines_seen}
    assert {e["profile"]: e["minutes_measured"] for e in engines_seen} == {
        "rapide": True,
        "precis": False,
    }
    side_by_side = max(learned["transcribe"] + learned["align"], learned["diarize"])
    assert shown["rapide"] == round(side_by_side + learned["attribute"], 1)
    assert (
        shown["precis"]
        == next(p for p in PRODUCTS if p.name == "precis").presentation.minutes_per_audio_hour
    )
    assert {r["profile"] for s in processing_times.export(data) for r in s["runs"]} == {"rapide"}
    versions = client.get(f"/api/seances/{session_id}/versions").json()["versions"]
    assert [v["profile"] for v in versions] == ["rapide"]

    # A rerun: the engine of the version shown; another one makes everything again.
    def rerun(**asked: str) -> int:
        return client.post(f"/api/seances/{session_id}/relancer", json=asked).status_code

    # The writings queued after the processing are not what this is about.
    with_db(data, lambda conn: jobs.finish(conn, job.id, error=None))
    with_db(data, lambda conn: conn.execute("DELETE FROM job WHERE kind = 'generation'"))
    assert rerun(etape="transcribe", moteur="precis") == 422
    assert rerun(etape="transcribe") == 202
    again = claim(data)
    assert again is not None and isinstance(again.params, jobs.ChainParams)
    assert again.params.profile == "rapide"
    assert Processor(data, FAKE_CHAIN).run_job(again).error is None
    with_db(data, lambda conn: jobs.finish(conn, again.id, error=None))
    assert rerun(etape="all", moteur="precis") == 202
    assert session(client, session_id)["profile"] == "precis"


def test_removing_an_engine_is_refused_while_a_session_waits_for_it(
    client: TestClient, store: Store, recording: Path
) -> None:
    session_id = import_(client, recording)
    refused = client.post("/api/moteurs/precis/retirer")
    assert refused.status_code == 409 and "pas encore traitées" in refused.json()["detail"]
    assert choose(client, session_id, "rapide") == 200
    removed = client.post("/api/moteurs/precis/retirer")
    assert removed.status_code == 200, removed.text
    assert store.models == {"commun"}  # only what it alone used
    assert removed.json()["kept_environments"] == ["Outils a-part"]  # said, not silent
    found = engines(client)
    assert found["precis"]["state"] == "to_install" and found["rapide"]["default"]
    assert client.put("/api/reglages/moteur", json={"moteur": "precis"}).status_code == 409


def test_the_only_engine_able_to_process_is_not_removed(client: TestClient, store: Store) -> None:
    store.models = {"propre", "ancien"}
    assert client.post("/api/moteurs/precis/retirer").status_code == 409
    assert store.models == {"propre", "ancien"}


def test_an_update_to_make_says_what_it_takes_replaces_and_since_when(
    client: TestClient, store: Store
) -> None:
    store.models = {"propre", "ancien"}
    found = engines(client)["precis"]
    assert found["state"] == "update" and not found["ready"]
    assert found["download_bytes"] == 3000  # one piece two stages lack: counted once
    assert found["replaced"] == [{"name": "ancien", "size_bytes": 2000}]
    assert found["freed_bytes"] == 2000
    since = found["update_since"]
    assert since is not None and engines(client)["precis"]["update_since"] == since

    started = client.post("/api/moteurs/precis/installer")
    assert started.status_code == 202 and [a["name"] for a in started.json()["started"]] == [
        "commun"
    ]
    store.models.add("commun")
    found = engines(client)["precis"]
    assert found["state"] == "installed" and found["update_since"] is None


def test_the_sessions_waiting_for_the_update_are_counted(
    client: TestClient, data: DataDir, store: Store, recording: Path
) -> None:
    for _ in range(3):
        import_(client, recording)
    store.models = {"propre", "ancien"}

    def wait(conn: sqlite3.Connection) -> None:
        for job_id, model in ((1, "commun"), (2, "commun"), (3, "aligneur-anglais")):
            waits = jobs.WaitsFor(reason="model_missing", language="fr", missing_models=[model])
            jobs.set_waits(conn, job_id, waits, language="fr", profile="precis")

    with_db(data, wait)
    found = engines(client)
    # The third only lacks its language; no session chose the other engine.
    assert (found["precis"]["waiting_sessions"], found["rapide"]["waiting_sessions"]) == (2, 0)


def test_a_model_of_an_old_revision_still_runs_and_says_what_to_replace(
    client: TestClient, store: Store
) -> None:
    store.outdated = ("commun",)
    found = engines(client)["precis"]
    assert found["state"] == "update" and found["ready"] and found["outdated"] == ["commun"]
    assert (found["download_bytes"], found["freed_bytes"]) == (3000, 3000)
    asked = client.post("/api/moteurs/precis/installer").json()
    assert asked == {"started": [], "to_replace": ["commun"]}


@pytest.mark.parametrize("wrong", ["altered", "outdated"])
def test_a_damaged_or_old_model_is_replaced_even_while_its_language_serves(
    client: TestClient, store: Store, monkeypatch: pytest.MonkeyPatch, wrong: str
) -> None:
    def refuse(*_: object) -> None:
        raise ConflictError("La langue « Français » sert encore.")

    monkeypatch.setattr("coulisses_app.languages.refuse_removal", refuse)
    replace = "/api/moteur/modeles/propre/remplacer"
    assert client.post(replace).status_code >= 400  # nothing wrong with it
    if wrong == "altered":
        store.altered = {"propre"}
    else:
        store.outdated = ("propre",)
    assert client.post("/api/moteurs/precis/installer").json()["to_replace"] == ["propre"]
    store.in_catalog = False
    assert client.post(replace).status_code >= 400  # could not come back: kept
    assert "propre" in store.models and store.fetched == []
    store.in_catalog = True
    assert client.delete("/api/moteur/modeles/propre").status_code == 409  # not removed alone
    assert client.post(replace).status_code == 202
    for _ in range(500):
        if store.fetched and "propre" in store.models:
            break
        time.sleep(0.01)
    assert store.fetched == ["propre"] and "propre" in store.models


def test_an_engine_never_installed_is_not_one_to_update(client: TestClient, store: Store) -> None:
    """The engine says `update` for a piece both share; the own one was never here."""
    store.models, store.outdated = {"commun"}, ("commun",)
    found = engines(client)
    assert found["precis"]["state"] == "to_install" and not found["precis"]["removable"]
    assert found["precis"]["update_since"] is None and found["rapide"]["state"] == "update"
    assert client.put("/api/reglages/moteur", json={"moteur": "precis"}).status_code == 409


def test_a_processing_stopped_midway_keeps_its_engine_here(
    client: TestClient, data: DataDir, store: Store, recording: Path
) -> None:
    session_id = import_(client, recording)
    job = claim(data)
    assert job is not None
    assert Processor(data, FAKE_CHAIN).run_job(job).error is None
    # As if it had failed on its last stage: runs made, no version shown.
    with_db(data, lambda conn: conn.execute("DELETE FROM active_run"))
    with_db(data, lambda conn: jobs.finish(conn, job.id, error="échec"))
    refused = client.post("/api/moteurs/precis/retirer")
    assert refused.status_code == 409 and "inachevé" in refused.json()["detail"]
    assert "propre" in store.models and engines(client)["precis"]["default"]
    assert choose(client, session_id, "rapide") == 409


def test_a_processing_stopped_before_it_was_taken_may_change_engine(
    client: TestClient, data: DataDir, recording: Path
) -> None:
    session_id = import_(client, recording)
    with_db(data, lambda conn: jobs.mark_stopped(conn, 1, only_queued=True))
    assert choose(client, session_id, "rapide") == 200
    assert session(client, session_id)["profile"] == "rapide"


def test_a_removal_that_fails_leaves_the_default_engine(client: TestClient, store: Store) -> None:
    store.in_use = True
    assert client.post("/api/moteurs/precis/retirer").status_code >= 400
    assert engines(client)["precis"]["default"] and "propre" in store.models


UPDATE = jobs.WaitsFor(
    reason="model_missing", language="fr", missing_models=["commun"], engine_update=True
)


class Waiting:
    """What the processings wait for, as the test says it."""

    def __init__(self) -> None:
        self.now: dict[str, jobs.WaitsFor | None] = {"precis": UPDATE, "rapide": UPDATE}

    def __call__(self, profile: str, language: str) -> jobs.WaitsFor | None:
        return self.now[profile]


@pytest.fixture
def waiting() -> Waiting:
    return Waiting()


@pytest.fixture
def processor(data: DataDir, waiting: Waiting) -> Processor:
    return Processor(data, FAKE_CHAIN, waits_for=waiting)


@pytest.fixture
def served(data: DataDir, store: Store, processor: Processor) -> TestClient:
    """With its processing, driven by the test (never started)."""
    models = EngineModels(
        "precis",
        read_catalog=store.catalog,
        read_installed=store.inventory,
        read_readiness=store.readiness,
        read_products=lambda: PRODUCTS,
        fetch=store.fetch,
    )
    return local_client(
        create_app(
            data,
            FAKE_CHAIN,
            profile="precis",
            processor=processor,
            web_dir=None,
            engine_store=models,
        )
    )


def left(view: dict[str, Any]) -> float:
    starts = datetime.strptime(view["processing_starts_at"], ISO_FORMAT).replace(tzinfo=UTC)
    return (starts - datetime.now(UTC)).total_seconds()


def past_due(data: DataDir) -> None:
    """As if the two minutes since the import were over."""
    with_db(
        data,
        lambda conn: conn.execute(
            "UPDATE job SET params = json_set(params, '$.starts_at', '2020-01-01T00:00:00Z')"
        ),
    )


def test_an_import_is_asked_who_was_there_only_once_the_engine_is_updated(
    served: TestClient, data: DataDir, recording: Path, processor: Processor, waiting: Waiting
) -> None:
    session_id = import_(served, recording, attendre_presents="true")
    view = session(served, session_id)
    assert view["processing_waits_for"]["engine_update"]  # said at once
    assert view["processing_starts_at"] is None  # no countdown meanwhile
    past_due(data)
    processor.release_waiting()  # not updated yet
    assert claim(data) is None

    waiting.now["precis"] = None
    processor.after_install()
    view = session(served, session_id)
    assert view["processing_waits_for"] is None and 100 < left(view) <= 120
    assert claim(data) is None
    past_due(data)
    assert claim(data) is not None  # then alone, as after any import


def test_one_already_answered_goes_as_soon_as_the_engine_is_updated(
    served: TestClient, data: DataDir, recording: Path, processor: Processor, waiting: Waiting
) -> None:
    session_id = import_(served, recording, attendre_presents="true")
    assert served.post(f"/api/seances/{session_id}/lancer").status_code == 200
    assert claim(data) is None
    waiting.now["precis"] = None
    processor.after_install()
    assert session(served, session_id)["processing_starts_at"] is None
    assert claim(data) is not None


def test_changing_to_an_engine_that_is_ready_asks_then_and_back_waits_again(
    served: TestClient, data: DataDir, recording: Path, waiting: Waiting
) -> None:
    session_id = import_(served, recording, attendre_presents="true")
    past_due(data)
    waiting.now["rapide"] = None
    url = f"/api/seances/{session_id}/moteur"
    view = served.put(url, json={"moteur": "rapide"}).json()
    assert view["processing_waits_for"] is None and left(view) > 100
    view = served.put(url, json={"moteur": "precis"}).json()
    assert view["processing_waits_for"]["engine_update"]


def test_another_wait_is_not_the_engines_update_and_keeps_its_countdown(
    served: TestClient, recording: Path, waiting: Waiting
) -> None:
    waiting.now["precis"] = UPDATE.model_copy(update={"engine_update": False})
    view = session(served, import_(served, recording, attendre_presents="true"))
    assert view["processing_waits_for"] is None and left(view) > 100


@pytest.mark.parametrize("replaces", [None, "ancien"])
def test_a_missing_piece_is_an_update_only_if_it_replaces_one(
    monkeypatch: pytest.MonkeyPatch, fake_languages: FakeLanguages, replaces: str | None
) -> None:
    piece = MissingPiece(
        code=ErrorCode.ENVIRONMENT_MISSING,
        stage=StageName.TRANSCRIBE,
        environment="base",
        message="absent",
        replaces=replaces,
    )

    def found(profile: str, root: Path | None = None, language: str = "fr") -> Readiness:
        return Readiness(profile=profile, language=language, ready=False, missing=(piece,))

    monkeypatch.setattr("coulisses_app.languages.engine_readiness", found)
    waits = languages.waits_for("precis", "fr")
    assert waits is not None and waits.engine_update is (replaces is not None)


def test_stopped_while_waiting_for_the_update_then_resumed(
    served: TestClient, data: DataDir, recording: Path, waiting: Waiting
) -> None:
    session_id = import_(served, recording, attendre_presents="true")

    def stop_and_resume() -> dict[str, Any]:
        assert served.post(f"/api/seances/{session_id}/arreter").status_code == 200
        return served.post(f"/api/seances/{session_id}/reprendre").json()

    view = stop_and_resume()  # not updated yet: still said, and nobody asked
    assert view["processing_waits_for"]["engine_update"] and view["processing_starts_at"] is None
    past_due(data)
    served.post(f"/api/seances/{session_id}/arreter")
    waiting.now["precis"] = None  # updated while it was stopped
    view = served.post(f"/api/seances/{session_id}/reprendre").json()
    assert view["processing_waits_for"] is None and left(view) > 100


def test_an_update_in_several_pieces_is_over_with_the_last(
    served: TestClient, data: DataDir, recording: Path, processor: Processor, waiting: Waiting
) -> None:
    session_id = import_(served, recording, attendre_presents="true")
    # The piece that replaced one is there; a new one is still missing.
    waiting.now["precis"] = UPDATE.model_copy(
        update={"engine_update": False, "engine_incomplete": True}
    )
    processor.after_install()
    view = session(served, session_id)
    assert view["processing_waits_for"]["engine_update"] and view["processing_starts_at"] is None
    # Then only its language: the update is over.
    waiting.now["precis"] = UPDATE.model_copy(update={"engine_update": False})
    processor.after_install()
    view = session(served, session_id)
    assert not view["processing_waits_for"]["engine_update"] and left(view) > 100


def test_a_processing_already_begun_never_asks_again(
    served: TestClient, data: DataDir, recording: Path, processor: Processor, waiting: Waiting
) -> None:
    waiting.now["precis"] = None
    session_id = import_(served, recording, attendre_presents="true")
    past_due(data)
    job = claim(data)
    assert job is not None and processor.run_job(job).error is None
    # Interrupted, then the application comes back with an engine to update.
    with_db(data, lambda conn: conn.execute("DELETE FROM job WHERE kind = 'generation'"))
    with_db(data, lambda conn: jobs.requeue(conn, job.id))
    past_due(data)  # as a version of the application that kept it left the job
    waiting.now["precis"] = UPDATE
    processor.foresee_updates()
    again = claim(data)
    assert again is not None and processor.run_job(again).held
    assert session(served, session_id)["processing_waits_for"]["engine_update"]
    waiting.now["precis"] = None
    processor.after_install()
    assert session(served, session_id)["processing_starts_at"] is None
    assert claim(data) is not None


def test_an_import_in_its_two_minutes_when_the_application_is_updated(
    served: TestClient, recording: Path, processor: Processor, waiting: Waiting
) -> None:
    waiting.now["precis"] = None
    session_id = import_(served, recording, attendre_presents="true")
    waiting.now["precis"] = UPDATE
    processor.foresee_updates()  # as at start
    view = session(served, session_id)
    assert view["processing_waits_for"]["engine_update"] and view["processing_starts_at"] is None


def test_a_download_ending_while_the_wait_is_written_leaves_nothing_stuck(
    data: DataDir, recording: Path, client: TestClient
) -> None:
    session_id = import_(client, recording, attendre_presents="true")
    answers = [UPDATE, None]  # seen missing, then there
    Processor(data, FAKE_CHAIN, waits_for=lambda *_: answers.pop(0)).foresee_updates()
    view = session(client, session_id)
    assert view["processing_waits_for"] is None and left(view) > 100


def test_each_engine_gives_its_marks_as_the_engine_does(client: TestClient) -> None:
    found = engines(client)
    assert found["rapide"]["strengths"] == [{"label": "En visio", "score": 3}]
    assert found["precis"]["strengths"] == []  # none given: nothing made up

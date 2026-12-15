"""The local service (ADR 0002): a JSON API on 127.0.0.1 and the built interface."""

from __future__ import annotations

import asyncio
import logging
import mimetypes
import os
import sqlite3
import subprocess
from collections.abc import AsyncGenerator, Generator
from contextlib import asynccontextmanager, contextmanager
from datetime import UTC, datetime
from importlib.metadata import version
from pathlib import Path
from typing import Annotated, Any, Literal

from coulisses.api import (
    ChainConfig,
    ErrorCode,
    RunNotSucceededError,
    models_dir,
    read_provenance,
)
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    PlainTextResponse,
    Response,
    StreamingResponse,
)
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from coulisses_app import (
    actions,
    capture,
    connector,
    corrections,
    engine_models,
    engines,
    exports,
    glossary_lists,
    jobs,
    languages,
    lossless,
    machine,
    marks,
    mixing,
    notes,
    preview,
    processing_times,
    projects,
    reminders,
    retention,
    search,
    sessions,
    settings,
    spaces,
    stopping,
    summaries,
    versions,
    voices,
    waveform,
)
from coulisses_app.bundle import build_identifier
from coulisses_app.local_only import LocalOnly
from coulisses_app.machine import memory_gb
from coulisses_app.media import UnreadableAudioError
from coulisses_app.paths import DataDir
from coulisses_app.processing import Processor
from coulisses_app.prompting import assembly
from coulisses_app.prompting.generate import PHASES_REF, TITLE_REF, ModelClient
from coulisses_app.prompting.ollama import InstalledModel, OllamaClient, OllamaError
from coulisses_app.status import StageView, stage_views
from coulisses_app.storage.db import connect, now_iso

log = logging.getLogger(__name__)


class AppInfo(BaseModel):
    data_dir: str
    engine_version: str
    app_version: str
    """The last version published (ADR 0064): the same between two publications."""
    app_build: str
    """Which code runs: `vX.Y.Z`, or `vX.Y.Z-<commits since>-g<commit>` between two
    versions (ADR 0064)."""
    pid: int
    """The service's process: the app in the Dock takes back one left running alone."""
    profile: str
    recovery_problems: list[str]
    loop_error: str | None = None
    """Said in French: the processing loop's own last error (not a job's); the queue may be
    stuck, the loop tries again every two seconds."""
    loop_error_detail: str | None = None
    """Its technical detail (developer mode)."""
    waiting_release_error: str | None = None
    """Said in French: the sessions waiting for a model could not be seen again (at start, or
    after a download); they stay waiting until the next start or the next download."""
    waiting_release_error_detail: str | None = None
    """Its technical detail (developer mode)."""
    writer_release_error: str | None = None
    """Said in French: the titles, chapters and summaries waiting for the language model could
    not be seen again; they stay waiting, tried again every minute."""
    writer_release_error_detail: str | None = None
    """Its technical detail (developer mode)."""


LOOP_ERROR = (
    "Le traitement des séances est arrêté par une erreur. Il réessaie toutes les deux "
    "secondes ; si cela dure, quittez puis relancez Coulisses."
)
WRITER_RELEASE_ERROR = (
    "Les titres, chapitres et résumés qui attendent le modèle de langage n'ont pas pu être "
    "revus : ils restent en attente, et Coulisses réessaie chaque minute."
)
RELEASE_ERROR = (
    "Les séances qui attendaient un modèle n'ont pas pu repartir. Elles réessaieront au "
    "prochain téléchargement ou au prochain lancement de Coulisses."
)

SERVICE_LOG = Path.home() / "Library" / "Logs" / "Coulisses" / "service.log"
"""Where the app in the Dock writes the service's output (ADR 0034)."""
CONNECTOR_PATHS = ("/api/connecteur/", "/api/reglages/connecteur/journal")
"""Read by the assistant's bridge or about it: its refusals said in French."""

Folder = Literal["donnees", "modeles", "journal"]


class Folders(BaseModel):
    """What can be shown in the Finder from the settings."""

    data: str
    models: str
    log: str | None
    """None until the app in the Dock has started the service once."""


_FOLDER_FIELDS: dict[str, str] = {"donnees": "data", "modeles": "models", "journal": "log"}


class EnvironmentRemoval(BaseModel):
    chemin: str
    """The environment's folder, as the inventory gives it."""


class StepsDismissal(BaseModel):
    gestes: list[Annotated[str, Field(min_length=1, max_length=500)]] = Field(max_length=100)
    """The requested steps not to be reminded of (ADR 0049)."""


class Activity(BaseModel):
    """What quitting the app would interrupt (ADR 0034)."""

    recording: bool
    processing: bool
    """A stage or a generation running now (it resumes at the next start)."""
    downloading: bool = False
    """A model downloading, or an environment installing (it resumes next time)."""


class SessionDetail(BaseModel):
    session: sessions.Session
    source: sessions.AudioSource | None
    stages: list[StageView]
    version: str | None = None
    """The « who said what » run of the version shown; None before the first is complete."""
    rerun: jobs.Rerun | None = None
    """What the latest processing of the session runs again; None for the first one."""
    other_sources: list[sessions.AudioSource] = []
    """Tracks beside the reference: microphones added (kept, not processed yet), the
    computer's sound (mixed in, ADR 0032)."""
    mix: mixing.MixFacts | None = None
    """The microphone mixed with the computer's sound, once made (from the job that used
    it, once the audio is purged); whether the computer's sound held anything."""
    heard_version: str | None = None
    """Changes when the file the page plays is replaced (a listening mix made, a track put
    in an MP4): the player loads it again, its byte ranges being of the former file. None
    without a sound to play, or while it records."""
    pace: dict[str, float] = {}
    """Minutes of work per hour of audio, by stage, learned on this Mac from processings of
    the same engine and sort as the latest (first, or rerun); a stage with no history is
    absent."""


class RerunRequest(BaseModel):
    etape: jobs.Rerun
    """transcribe: the transcription (and the alignment); diarize: the voices; all: both."""
    presents: int | None = Field(default=None, ge=1)
    """For the voices (diarize, all): the minimum of voices to look for (P3)."""
    langue: str | None = None
    """For the text (transcribe, all): its language; by default the shown version's."""
    moteur: str | None = None
    """Another engine, only with `all` (ADR 0100); by default the shown version's."""


class EngineRequest(BaseModel):
    moteur: str
    """The name of a product profile, as `GET /api/moteurs` gives it."""


class LanguageRequest(BaseModel):
    langue: str


class LanguageView(BaseModel):
    """A language the chain transcribes, for the settings and the choice (ADR 0072)."""

    language: str
    label: str
    installed: bool
    """Nothing is missing to process a session in it."""
    missing_models: list[str]
    download_bytes: int
    models: list[str]
    own_models: list[str]
    """The models only it needs: removing them removes the language."""
    downloads: list[engine_models.ModelAction]
    used_by: languages.UsedBy


class ResumeRequest(BaseModel):
    presents: int | None = Field(default=None, ge=1)


class AttendeesRequest(BaseModel):
    person_ids: list[int] = []
    unnamed: int | None = None


class ConnectorRequest(BaseModel):
    open: bool


class SpaceRequest(BaseModel):
    name: str | None = None
    voice_recognition: bool | None = None
    theatre: bool | None = None
    """« Jeu et personnages » (ADR 0091)."""
    archived: bool | None = None
    connector_access: bool | None = None
    connector_names: bool | None = None
    voice_recognition_offered: Literal[True] | None = None
    """« Reconnaître ces voix la prochaine fois ? » shown or answered: only ever true."""
    template: str = "vide"
    """At creation only: impro, reunion or vide (ADR 0020)."""
    language: str | None = None
    """Its default language (ADR 0072); « fr » at creation when not given."""


class OfferedActionRequest(BaseModel):
    action_ref: str | None = None


class GenerationRequest(BaseModel):
    action_ref: str
    model: str | None = None
    """None: the default model (and a given one becomes the default)."""


class ModelRequest(BaseModel):
    model: str = Field(min_length=1)


class TitleRequest(BaseModel):
    title: str


class WritingAdvice(BaseModel):
    """The language model advised to this Mac (Rédaction tab; lot 11g of the plan)."""

    memory_gb: float | None
    """None: the Mac's memory could not be read."""
    model: str | None
    """None: none advised for this Mac yet (not measured), or under the minimum."""
    installed: bool
    minimum_gb: int
    """Under it, writing may run out of memory."""


def writing_advice(found: list[InstalledModel]) -> WritingAdvice:
    rules = assembly.settings()
    memory = memory_gb()
    tier = assembly.advice_for(memory, rules.advice) if memory is not None else None
    model = tier.model if tier is not None and tier.model else None
    return WritingAdvice(
        memory_gb=memory,
        model=model,
        installed=model is not None and any(m.name == model for m in found),
        minimum_gb=rules.writing_min_memory_gb,
    )


class ModelsInfo(BaseModel):
    reachable: bool
    error: str | None
    available: bool
    """A language model can write: Ollama answers, with at least one model. False: titles,
    chapters and summaries wait for it (Ollama is optional); the processing does not."""
    default: str
    """The summaries' model: the one offered first when a summary is asked."""
    writings: dict[settings.Writing, str]
    """The model of each writing: title, chapters, summaries (ADR 0039)."""
    models: list[InstalledModel]
    advice: WritingAdvice


STOP_DELAY_S = 3.0
"""Between « Arrêter » and the stop: time to take it back (ADR 0058)."""


class StopSoon(BaseModel):
    state: capture.RecordingState
    delay_s: float
    """When the service stops it, from now: the page counts down to it."""


class SpaceMoveRequest(BaseModel):
    espace: int


class SpaceMoved(BaseModel):
    session: sessions.Session
    unchecked: list[str]
    """The people of the old space who were checked, unchecked by the move: said."""


class MuteRequest(BaseModel):
    coupe: bool
    """True: the track (the computer's sound, a microphone, or all the microphones) is cut for
    now (silence written); false: it is back."""


class RecordingRequest(BaseModel):
    espace: int | None = None
    projet: int | None = None
    presents: list[int] = []
    non_nommes: int | None = None
    micro: int | None = None
    """Index of the input device; None: the system's default microphone."""
    micros_en_plus: list[int] = []
    """Microphones added, recording at the same time (often an iPhone), each its file."""
    son_ordinateur: bool = False
    """The computer's sound too: a meeting online or hybrid (ADR 0032)."""
    langue: str | None = None
    """By default the space's (ADR 0072)."""


class AddMicrophoneRequest(BaseModel):
    micro: int
    """Index of the input device, from GET /api/micros."""


class MarkerRequest(BaseModel):
    kind: marks.MarkerKind
    at_s: float | None = None
    """None: now. A time already recorded: a marker taken back by mistake, put back."""


class TimedNoteRequest(BaseModel):
    text: str
    at_s: float
    """Recorded time when its first letter was typed."""


class RetentionInfo(BaseModel):
    settings: retention.RetentionSettings
    coming: list[retention.Announcement]
    """Purges announced and not done yet: the banner."""
    journal: list[retention.LogEntry]
    backups: list[retention.Backup]
    problems: list[str]
    """What the last check could not do."""


class RetentionRequest(BaseModel):
    retention_days: int
    notice_days: int


class ProjectRequest(BaseModel):
    name: str | None = None
    archived: bool | None = None


class SessionProjectRequest(BaseModel):
    projet: int | None
    """None: no project."""


class SessionsProjectRequest(BaseModel):
    seances: list[str] = Field(min_length=1)
    projet: int | None
    """None: no project."""


class TermsRequest(BaseModel):
    texte: str
    """Terms separated by commas or line breaks."""


class UndoTermsRequest(BaseModel):
    entrees: list[spaces.GlossaryEntry] = []
    """The `entries` the addition returned, as they were."""
    completes: list[glossary_lists.Completed] = []
    """The `completed` it returned, as they were."""


class ListedSession(sessions.Session):
    processing_stages: list[StageView] | None = None
    """The stages of the processing under way, as on the session page; None when nothing
    runs. Only what the engine publishes, nothing estimated (P8)."""


class ExportFolderRequest(BaseModel):
    dossier: str | None


class ExportRequest(BaseModel):
    contenu: Literal["tout", "resume", "transcript"] = "tout"
    format: exports.Format = "docx"
    resume: int | None = None
    ou: exports.Where = "ailleurs"
    remplacer: bool = False


class Exported(BaseModel):
    fichier: str | None
    """The file written, its whole path; None: « Enregistrer » cancelled, nothing written."""
    resume: str | None
    """The summary in it (its action's name); None: the transcript only."""


class ShowRequest(BaseModel):
    fichier: str


class PurgeAlertToShow(BaseModel):
    alert: retention.PurgeAlert | None
    """None: nothing to show, or already shown."""


class AlertShownRequest(BaseModel):
    key: str


class KeepAudioRequest(BaseModel):
    keep: bool


class AudioRemoved(BaseModel):
    session: sessions.Session
    problems: list[str]
    """What stayed on the disk; the audio is gone from Coulisses anyway."""


class Deleted(BaseModel):
    problems: list[str]
    """What could not be done on the disk; the session is gone from Coulisses anyway."""


class PowerInfo(BaseModel):
    on_battery: bool


class ActionRequest(BaseModel):
    name: str
    description: str = ""
    prompt: str


class NoteRequest(BaseModel):
    text: str


class PersonRequest(BaseModel):
    name: str | None = None
    kind: str | None = None
    role: str | None = None
    archived: bool | None = None


class GlossaryRequest(BaseModel):
    term: str | None = None
    category: str | None = None
    variants: list[str] | None = None
    archived: bool | None = None


class Imported(BaseModel):
    id: str


def _not_found(what: str) -> HTTPException:
    return HTTPException(status_code=404, detail=what)


def create_app(
    data: DataDir,
    chain: ChainConfig,
    *,
    profile: str,
    processor: Processor | None,
    web_dir: Path | None,
    recovery_problems: list[str] | None = None,
    model_client: ModelClient | None = None,
    recorder: capture.Recorder | None = None,
    watcher: retention.Watcher | None = None,
    engine_store: engine_models.EngineModels | None = None,
    app_build: str | None = None,
    dev: bool = False,
) -> FastAPI:
    """`processor` is started and stopped with the service; None in tests that drive it.
    `model_client` answers the list of installed models (Ollama by default). `app_build`:
    which code runs (`bundle.build_identifier` by default). `dev`: Coulisses (dév), whose
    connector has its own launcher and name (ADR 0065). `profile`: the engine taken while
    none is chosen in the Réglages (ADR 0100)."""
    app_build = build_identifier() if app_build is None else app_build
    model_client = model_client or (processor.model_client if processor else OllamaClient())
    recorder = recorder or capture.Recorder(data)
    engine_store = engine_store or engine_models.EngineModels(profile)
    if processor is not None:
        engine_store.after_install = processor.after_install

    def _default_engine() -> str:
        conn = connect(data)
        try:
            return engines.default(conn, profile)
        finally:
            conn.close()

    def _language(code: str | None, engine: str | None = None) -> str | None:
        """A language asked for, refused unless the engine (the default one if not given)
        handles it (ADR 0072)."""
        if code is None:
            return None
        return languages.check(engine or _default_engine(), code, engine_store.root).language

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncGenerator[None]:
        # The models shipped with the app, installed from it without the network (engine
        # ADR 0081), before a processing resumes: a failure to look is logged and seen again
        # at the next start (the model is shown missing meanwhile); an install that fails is
        # a task said like any download.
        try:
            engine_store.install_shipped()
        except Exception:
            log.exception("installing the models shipped with the application")
        if processor is not None:
            processor.start()
        if watcher is not None:
            watcher.start()
        try:
            yield
        finally:
            if watcher is not None:
                watcher.stop()
            try:
                # Downloads stop; their partial folders are kept (engine ADR 0035).
                engine_store.shutdown()
            finally:
                try:
                    # A stop under way is waited for; one still waiting is dropped, and the
                    # recording is closed properly below, never lost (spec §7.2, ADR 0058).
                    app.state.delayed_stop.shutdown()
                    # A recording in progress is closed properly, never lost (spec §7.2).
                    recorder.shutdown(profile=_default_engine())
                finally:
                    if processor is not None:
                        processor.stop()

    app = FastAPI(
        title="Coulisses", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None
    )
    # Only Coulisses' own page talks to the service: no other site, no other host name.
    app.add_middleware(LocalOnly)

    @contextmanager
    def _db() -> Generator[sqlite3.Connection]:
        conn = connect(data)
        try:
            yield conn
        finally:
            conn.close()

    @app.exception_handler(spaces.SpaceError)
    async def refused(_: Request, exc: spaces.SpaceError) -> JSONResponse:
        """Requests that cannot be honoured, with the French reason (spaces, corrections)."""
        status = (
            404
            if isinstance(exc, spaces.NotFoundError)
            else 409
            if isinstance(exc, (corrections.VersionChangedError, spaces.ConflictError))
            else 422
        )
        return JSONResponse(status_code=status, content={"detail": str(exc)})

    @app.exception_handler(connector.ConnectorError)
    async def connector_refused(_: Request, exc: connector.ConnectorError) -> JSONResponse:
        return JSONResponse(status_code=exc.status, content={"detail": str(exc)})

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, exc: RequestValidationError) -> JSONResponse:
        """The connector says, in French, which parameter is wrong (contract §1): the
        assistant reads it. The other routes keep FastAPI's answer, read by the page."""
        if not request.url.path.startswith(CONNECTOR_PATHS):
            return await request_validation_exception_handler(request, exc)
        first = exc.errors()[0]
        name = first["loc"][-1]
        integer = str(first.get("type", "")).startswith("int")
        reason = "doit être un nombre entier" if integer else "n'est pas valide"
        return JSONResponse(status_code=422, content={"detail": f"« {name} » {reason}."})

    problems = recovery_problems or []

    @app.get("/api/temps-de-traitement")
    def processing_times_export() -> JSONResponse:
        """The processing times and this Mac (ADR 0095), as a file the user saves and sends
        on (P1: nothing leaves the Mac otherwise)."""
        described = {
            **machine.describe(),
            "app_version": version("coulisses-app"),
            "app_build": app_build,
            "engine_version": version("coulisses"),
        }
        stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
        return JSONResponse(
            {
                "format": processing_times.FORMAT,
                "exported_at": now_iso(),
                "machine": described,
                "sessions": processing_times.export(data),
            },
            headers={
                "Content-Disposition": "attachment; filename="
                f"coulisses-temps-de-traitement-{stamp}.json"
            },
        )

    @app.get("/api/etat")
    def info() -> AppInfo:
        return AppInfo(
            data_dir=str(data.root),
            engine_version=version("coulisses"),
            app_version=version("coulisses-app"),
            app_build=app_build,
            pid=os.getpid(),
            profile=_default_engine(),
            recovery_problems=problems,
            loop_error=LOOP_ERROR if processor and processor.loop_error else None,
            loop_error_detail=processor.loop_error if processor else None,
            waiting_release_error=RELEASE_ERROR if processor and processor.release_error else None,
            waiting_release_error_detail=processor.release_error if processor else None,
            writer_release_error=WRITER_RELEASE_ERROR
            if processor and processor.writer_release_error
            else None,
            writer_release_error_detail=processor.writer_release_error if processor else None,
        )

    def _folders() -> Folders:
        return Folders(
            data=str(data.root),
            models=str(models_dir()),
            log=str(SERVICE_LOG) if SERVICE_LOG.is_file() else None,
        )

    @app.get("/api/dossiers")
    def folders() -> Folders:
        return _folders()

    @app.post("/api/dossiers/{quoi}/ouvrir", status_code=204)
    def open_folder(quoi: Folder) -> None:
        """Shown in the Finder (the log selected in its folder). Nothing else is opened."""
        target = getattr(_folders(), _FOLDER_FIELDS[quoi])
        if target is None or not Path(target).exists():
            raise _not_found("Ce dossier n'existe pas encore.")
        command = ["open", "-R", target] if quoi == "journal" else ["open", target]
        try:
            subprocess.run(command, check=True, timeout=10, capture_output=True)
        except (OSError, subprocess.SubprocessError) as exc:
            log.warning("opening %s: %s", target, exc)
            raise HTTPException(
                status_code=422, detail="Le Finder n'a pas pu ouvrir ce dossier."
            ) from exc

    # -- the engine's models (spec §7.12, ADR 0036) ------------------------------------

    @app.get("/api/moteur/modeles")
    def engine_models_view() -> engine_models.ModelsView:
        return engine_store.view(_default_engine())

    # -- one or two engines (ADR 0100) --------------------------------------------------

    @app.get("/api/moteurs")
    def list_engines() -> list[engines.EngineView]:
        """The engines offered, the shipped default first. No network."""
        with _db() as conn:
            return engines.view(conn, engine_store, profile, data)

    @app.post("/api/moteurs/{moteur}/installer", status_code=202)
    def install_engine(moteur: str) -> engines.Installing:
        """Downloads what it lacks, or its update: each piece is a task of
        `/api/moteur/telechargements`."""
        return engines.install(engine_store, moteur)

    @app.post("/api/moteurs/{moteur}/retirer")
    def remove_engine(moteur: str) -> engines.Removed:
        with _db() as conn:
            return engines.remove(conn, engine_store, moteur, profile, data)

    @app.put("/api/reglages/moteur")
    def set_default_engine(demande: EngineRequest) -> list[engines.EngineView]:
        """The engine of the sessions for which none is chosen, from now on."""
        with _db() as conn:
            engines.set_default(conn, engine_store, demande.moteur)
            return engines.view(conn, engine_store, profile, data)

    @app.put("/api/seances/{session_id}/moteur")
    def set_session_engine(session_id: str, demande: EngineRequest) -> sessions.Session:
        """The engine of a session, until its processing is taken (409 after)."""
        engines.check(engine_store, demande.moteur)
        before = sessions.get_session(data, session_id)
        if before is None:
            raise _not_found("Séance introuvable.")
        if before.profile_editable:
            languages.check(demande.moteur, before.language, engine_store.root)
        session = sessions.set_engine(data, session_id, demande.moteur)
        if processor is not None:
            processor.release_waiting()
            processor.foresee_updates()
            processor.wake()
        return sessions.get_session(data, session_id) or session  # with what it waits for now

    @app.get("/api/moteur/telechargements")
    def engine_actions() -> list[engine_models.ModelAction]:
        return engine_store.actions()

    @app.post("/api/moteur/modeles/{cle}/telecharger", status_code=202)
    def download_model(cle: str) -> engine_models.ModelAction:
        return engine_store.start("model", cle)

    @app.post("/api/moteur/modeles/{cle}/remplacer", status_code=202)
    def replace_model(cle: str) -> engine_models.ModelAction:
        """Damaged or of an old revision: removed, then downloaded again."""
        return engine_store.replace(cle)

    @app.post("/api/moteur/environnements/{nom}/installer", status_code=202)
    def install_environment(nom: str) -> engine_models.ModelAction:
        return engine_store.start("environment", nom)

    @app.post("/api/moteur/{genre}/{nom}/annuler", status_code=204)
    def cancel_engine_task(genre: Literal["modeles", "environnements"], nom: str) -> None:
        engine_store.cancel("model" if genre == "modeles" else "environment", nom)

    @app.delete("/api/moteur/{genre}/{nom}/telechargement", status_code=204)
    def forget_engine_task(genre: Literal["modeles", "environnements"], nom: str) -> None:
        engine_store.forget("model" if genre == "modeles" else "environment", nom)

    @app.post("/api/moteur/environnements/retirer", status_code=204)
    def remove_environment(demande: EnvironmentRemoval) -> None:
        engine_store.remove_environment(demande.chemin)

    @app.delete("/api/moteur/modeles/{cle}", status_code=204)
    def remove_model(cle: str) -> None:
        # A model only a language needs stays while that language serves (ADR 0072).
        with _db() as conn:
            for engine in dict.fromkeys([profile, *(p.name for p in engine_store.products())]):
                languages.refuse_removal(conn, engine, cle, engine_store.root)
        engine_store.remove(cle)

    @app.get("/api/langues")
    def list_languages() -> list[LanguageView]:
        """The languages the chain transcribes, French first (ADR 0072). No network."""
        found = languages.supported(_default_engine(), engine_store.root)
        owned = languages.own_models(found)
        actions = [a for a in engine_store.actions() if a.kind == "model"]
        with _db() as conn:
            return [
                LanguageView(
                    language=s.language,
                    label=s.label,
                    installed=not s.missing_models,
                    missing_models=list(s.missing_models),
                    download_bytes=s.download_bytes,
                    models=languages.models_of(s),
                    own_models=owned[s.language],
                    downloads=[a for a in actions if a.name in languages.models_of(s)],
                    used_by=languages.used_by(conn, s.language),
                )
                for s in found
            ]

    # -- the requested steps (ADR 0049): what the user asked not to be reminded of --------

    @app.get("/api/gestes-ecartes")
    def dismissed_steps() -> list[str]:
        with _db() as conn:
            return settings.dismissed_steps(conn)

    @app.post("/api/gestes-ecartes")
    def dismiss_steps(demande: StepsDismissal) -> list[str]:
        with _db() as conn:
            return settings.dismiss_steps(conn, demande.gestes)

    @app.get("/api/activite")
    def activity() -> Activity:
        with _db() as conn:
            running = bool(jobs.running_jobs(conn))
        return Activity(
            recording=recorder.state() is not None,
            processing=running,
            downloading=engine_store.downloading(),
        )

    @app.get("/api/seances")
    def list_sessions() -> list[ListedSession]:
        """`processing_stages`: only for a session whose processing runs, read like the
        session page's, so that the list and the page show the same progress."""
        return [
            ListedSession(
                **s.model_dump(),
                processing_stages=stage_views(data, chain, s.id)
                if s.processing_started_at is not None
                else None,
            )
            for s in sessions.list_sessions(data)
        ]

    @app.post("/api/seances", status_code=201)
    def import_session(
        fichier: Annotated[UploadFile, File()],
        espace: Annotated[int | None, Form()] = None,
        projet: Annotated[int | None, Form()] = None,
        presents: Annotated[list[int] | None, Form()] = None,
        non_nommes: Annotated[int | None, Form()] = None,
        date_fichier_ms: Annotated[int | None, Form()] = None,
        attendre_presents: Annotated[bool, Form()] = False,
        langue: Annotated[str | None, Form()] = None,
    ) -> Imported:
        """`presents`: the people checked (repeated field); `non_nommes`: people present
        whom nobody names, added to them as a minimum of voices (P3). `attendre_presents`:
        an import in one gesture; its processing waits for the people present (ADR 0069)
        until `/lancer`, or for `jobs.WAIT_FOR_ATTENDEES_S`. `langue`: by default the
        space's (ADR 0072)."""
        language = _language(langue)
        recorded_at = (
            datetime.fromtimestamp(date_fichier_ms / 1000, tz=UTC) if date_fichier_ms else None
        )
        try:
            session_id = sessions.import_recording(
                data,
                fichier.file,
                fichier.filename or "enregistrement",
                space_id=espace,
                project_id=projet,
                attendee_ids=presents or [],
                unnamed_attendees=non_nommes,
                recorded_at=recorded_at,
                profile=_default_engine(),
                wait_for_attendees=attendre_presents,
                language=language,
            )
        except (UnreadableAudioError, ValueError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if processor is not None:
            processor.foresee_updates()
            processor.wake()
        return Imported(id=session_id)

    @app.post("/api/seances/{session_id}/lancer")
    def start_processing(session_id: str) -> sessions.Session:
        """The processing waiting for the people present starts now: with those checked
        (`/presents` first), or without. Nothing waiting (started already): it changes
        nothing."""
        conn = connect(data)
        try:
            jobs.start_now(conn, session_id)
        finally:
            conn.close()
        session = sessions.get_session(data, session_id)
        if session is None:
            raise _not_found("Séance introuvable.")
        if processor is not None:
            processor.wake()
        return session

    @app.get("/api/seances/{session_id}")
    def session_detail(session_id: str) -> SessionDetail:
        session = sessions.get_session(data, session_id)
        if session is None:
            raise _not_found("Séance introuvable.")
        conn = connect(data)
        try:
            shown = conn.execute(
                "SELECT run_id FROM active_run WHERE session_id = ? AND stage = 'attribute'",
                (session_id,),
            ).fetchone()
            latest = jobs.latest_job(conn, session_id)
            used_mix = jobs.latest_mix(conn, session_id)
        finally:
            conn.close()
        return SessionDetail(
            session=session,
            source=sessions.reference_source(data, session_id),
            stages=stage_views(data, chain, session_id),
            version=shown["run_id"] if shown else None,
            other_sources=sessions.other_sources(data, session_id),
            rerun=latest.params.rerun
            if latest is not None and isinstance(latest.params, jobs.ChainParams)
            else None,
            # Once the audio is purged, from the job that used it (P7).
            mix=mixing.read_facts(data, session_id)
            or (mixing.MixFacts.model_validate(used_mix) if used_mix is not None else None),
            heard_version=waveform.heard_version(data, session_id),
            pace=processing_times.pace(
                data,
                profile=session.profile or _default_engine(),
                rerun=latest is not None
                and isinstance(latest.params, jobs.ChainParams)
                and latest.params.rerun is not None,
            ),
        )

    @app.get("/api/seances/{session_id}/onde")
    def waveform_levels(
        session_id: str,
        barres: int = Query(ge=1, le=20_000),
        debut: float | None = Query(default=None, ge=0),
        fin: float | None = Query(default=None, ge=0),
    ) -> waveform.Waveform:
        """The measured waveform of the sound played (ADR 0092), in `barres` levels; only
        those of one passage with `debut` and `fin`, in seconds (ADR 0094). 409 while it is
        measured, or while it records: the page draws its own meanwhile. A passage gives the
        whole slices it touches (up to 50 ms more on each side), cut at the end of the
        sound; `duration_s` stays the session's."""
        if sessions.get_session(data, session_id) is None:
            raise _not_found("Séance introuvable.")
        if debut is not None and fin is not None and fin <= debut:
            raise HTTPException(status_code=422, detail="La fin du passage doit suivre son début.")
        try:
            return waveform.levels(data, session_id, barres, debut, fin)
        except waveform.NotReady:
            raise HTTPException(
                status_code=409, detail="L'onde du son est en préparation."
            ) from None
        except waveform.NoWaveform as exc:
            raise _not_found(str(exc)) from None
        except waveform.OutsideSound as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from None

    @app.get("/api/seances/{session_id}/versions")
    def session_versions(session_id: str) -> versions.Versions:
        return versions.list_versions(data, session_id)

    @app.post("/api/seances/{session_id}/versions/{run_id}/afficher")
    def show_version(session_id: str, run_id: str) -> versions.Versions:
        versions.show(data, session_id, run_id)
        return versions.list_versions(data, session_id)

    @app.post("/api/seances/{session_id}/relancer", status_code=202)
    def rerun(session_id: str, demande: RerunRequest) -> sessions.Session:
        """Run the transcription, the voices or both again, from the version shown: a new
        version, which replaces it once complete, with the corrections carried over."""
        attendees = demande.presents if demande.etape in ("diarize", "all") else None
        if demande.moteur is not None:
            engines.check(engine_store, demande.moteur)
        versions.request_rerun(
            data,
            session_id,
            demande.etape,
            attendees=attendees,
            profile=demande.moteur,
            language=_language(
                demande.langue, demande.moteur or versions.shown_profile(data, session_id)
            ),
        )
        if processor is not None:
            processor.wake()
        session = sessions.get_session(data, session_id)
        assert session is not None
        return session

    @app.post("/api/seances/{session_id}/arreter")
    def stop_processing(session_id: str, response: Response) -> sessions.Session:
        """The user stops the session's processing, waiting or running (« si en fait je ne
        veux pas la faire »): the stages made are kept, « Reprendre » goes on with the rest.
        The session says it (`processing_stopped`). 202: asked, not over yet (its running
        stage ends first; `job_state` still running)."""
        if sessions.get_session(data, session_id) is None:
            raise _not_found("Séance introuvable.")
        if processor is not None:
            outcome = processor.stop_processing(session_id)
        else:
            # No processing here (tests): only one waiting in the queue can be stopped.
            conn = connect(data)
            try:
                job = jobs.latest_job(conn, session_id)
                marked = job is not None and jobs.mark_stopped(conn, job.id, only_queued=True)
            finally:
                conn.close()
            outcome = "stopped" if marked else "nothing"
        if outcome == "stopping":
            response.status_code = 202
        if outcome == "nothing":
            raise HTTPException(
                status_code=409, detail="Aucun traitement de cette séance n'est en cours."
            )
        session = sessions.get_session(data, session_id)
        assert session is not None
        return session

    @app.post("/api/seances/{session_id}/reprendre")
    def resume(session_id: str, demande: ResumeRequest | None = None) -> sessions.Session:
        """Put the latest failed job back in the queue: the stages that succeeded are kept.
        `presents` changes the minimum of voices (after « too few speakers »)."""
        conn = connect(data)
        try:
            job = jobs.latest_job(conn, session_id)
            if job is None:
                raise _not_found("Cette séance n'a jamais été traitée.")
            if job.state != "failed":
                raise HTTPException(
                    status_code=409, detail="Le traitement de cette séance n'est pas en échec."
                )
            if retention.audio_status(data, session_id).state == "removed":
                raise HTTPException(status_code=409, detail=versions.AUDIO_GONE)
            if demande is not None and demande.presents is not None:
                # Only a diarization refused for too few voices may be redone with another
                # minimum: after any other failure, the successful runs (diarization
                # included) are reused, and they were made with the former minimum.
                if not _refused_for_too_few_voices(data, session_id, job.id):
                    raise HTTPException(
                        status_code=409,
                        detail="Le nombre de présents ne peut changer qu'après une diarisation "
                        "refusée pour trop peu de voix.",
                    )
                resumed = jobs.resume_with_attendees(conn, job, demande.presents)
            else:
                resumed = jobs.requeue(conn, job.id, only_failed=True)
            if not resumed:  # resumed by another click meanwhile
                raise HTTPException(
                    status_code=409, detail="Le traitement de cette séance a déjà repris."
                )
        finally:
            conn.close()
        if processor is not None:
            processor.foresee_updates()
            processor.wake()
        session = sessions.get_session(data, session_id)
        assert session is not None
        return session

    @app.get("/api/seances/{session_id}/executions/{run_id}/provenance")
    def provenance(session_id: str, run_id: str) -> dict[str, Any]:
        folder = _run_folder(data, session_id, run_id)
        prov = read_provenance(folder)
        if prov is None:
            raise HTTPException(status_code=409, detail="Cette étape n'est pas terminée.")
        return prov.model_dump(mode="json")

    @app.get("/api/seances/{session_id}/apercu")
    def session_preview(session_id: str) -> preview.Preview:
        """While it is processed: the text once transcribed, before anyone is told apart
        (ADR 0058), with what was marked during the recording."""
        if sessions.get_session(data, session_id) is None:
            raise _not_found("Séance introuvable.")
        try:
            return preview.preview(data, session_id)
        except preview.PreviewError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.get("/api/seances/{session_id}/transcript")
    def transcript(session_id: str) -> corrections.CorrectedView:
        """The corrected view: the active run with the user's corrections applied."""
        return _corrected(data, session_id)

    # `version`: the « who said what » run the page shows; a correction made for another
    # one is refused (409), never written elsewhere (step 7).
    @app.post("/api/seances/{session_id}/corrections", status_code=201)
    def add_correction(
        session_id: str, demande: corrections.Request, version: str | None = None
    ) -> corrections.CorrectedView:
        return corrections.add(data, session_id, demande.model_dump(), version=version)

    @app.post("/api/seances/{session_id}/corrections/{edit_id}/annuler")
    def undo_correction(
        session_id: str, edit_id: int, version: str | None = None
    ) -> corrections.CorrectedView:
        return corrections.undo(data, session_id, edit_id, version=version)

    @app.post("/api/seances/{session_id}/corrections/{edit_id}/retablir")
    def redo_correction(
        session_id: str, edit_id: int, version: str | None = None
    ) -> corrections.CorrectedView:
        return corrections.redo(data, session_id, edit_id, version=version)

    # « Remettre votre correction ? » (ADR 0097): oui, or non.
    @app.post("/api/seances/{session_id}/a-reprendre/{edit_id}/remettre", status_code=201)
    def put_back_correction(
        session_id: str, edit_id: int, version: str | None = None
    ) -> corrections.CorrectedView:
        return corrections.put_back(data, session_id, edit_id, version=version)

    @app.post("/api/seances/{session_id}/a-reprendre/{edit_id}/ecarter")
    def dismiss_correction(
        session_id: str, edit_id: int, version: str | None = None
    ) -> corrections.CorrectedView:
        return corrections.dismiss(data, session_id, edit_id, version=version)

    @app.post("/api/seances/{session_id}/repliques/{turn}/texte-d-origine")
    def reset_text(
        session_id: str, turn: int, version: str | None = None
    ) -> corrections.CorrectedView:
        return corrections.reset_text(data, session_id, turn, version=version)

    @app.put("/api/seances/{session_id}/espace")
    def move_session(session_id: str, demande: SpaceMoveRequest) -> SpaceMoved:
        unchecked = spaces.move_session(data, session_id, demande.espace)
        session = sessions.get_session(data, session_id)
        assert session is not None
        return SpaceMoved(session=session, unchecked=unchecked)

    @app.put("/api/seances/{session_id}/langue")
    def set_language(session_id: str, demande: LanguageRequest) -> sessions.Session:
        """The language of a session whose text is not made yet (ADR 0072); 409 after,
        where « Refaire le texte » takes one."""
        before = sessions.get_session(data, session_id)
        if before is None:
            raise _not_found("Séance introuvable.")
        spoken = _language(demande.langue, before.profile)
        assert spoken is not None
        session = sessions.set_language(data, session_id, spoken)
        if processor is not None:
            processor.release_waiting()
            processor.foresee_updates()
            processor.wake()
        return sessions.get_session(data, session_id) or session  # with what it waits for now

    @app.put("/api/seances/{session_id}/presents")
    def set_attendees(session_id: str, demande: AttendeesRequest) -> sessions.Session:
        spaces.set_attendees(data, session_id, demande.person_ids, demande.unnamed)
        session = sessions.get_session(data, session_id)
        assert session is not None
        return session

    # -- spaces, people, glossary ---------------------------------------------------

    @app.get("/api/espaces")
    def list_spaces() -> list[spaces.Space]:
        return spaces.list_spaces(data)

    @app.post("/api/espaces", status_code=201)
    def create_space(demande: SpaceRequest) -> spaces.Space:
        return spaces.create_space(
            data,
            demande.name or "",
            demande.template,
            language=_language(demande.language) or jobs.DEFAULT_LANGUAGE,
        )

    @app.get("/api/espaces/{space_id}/actions")
    def space_actions(space_id: int) -> list[spaces.SpaceAction]:
        return spaces.space_actions(data, space_id)

    @app.put("/api/espaces/{space_id}/resume-propose")
    def set_offered_action(
        space_id: int, demande: OfferedActionRequest
    ) -> list[spaces.SpaceAction]:
        if demande.action_ref is not None:
            _check_action(data, demande.action_ref)
        return spaces.set_offered_action(data, space_id, demande.action_ref)

    # -- summaries --------------------------------------------------------------------

    @app.get("/api/modeles")
    def models() -> ModelsInfo:
        conn = connect(data)
        try:
            writings = settings.writing_models(conn)
        finally:
            conn.close()
        try:
            found = model_client.models()
        except OllamaError as exc:
            return ModelsInfo(
                reachable=False,
                error=str(exc),
                available=False,
                default=writings["resume"],
                writings=writings,
                models=[],
                advice=writing_advice([]),
            )
        if found and processor is not None:
            # Seen just now: what waited for it goes without waiting for the next look. A
            # failure there is said by the service, never the list's (`writer_release_error`).
            processor.see_writer_again()
        return ModelsInfo(
            reachable=True,
            error=None,
            available=bool(found),
            default=writings["resume"],
            writings=writings,
            models=found,
            advice=writing_advice(found),
        )

    @app.put("/api/reglages/modeles/{redaction}")
    def set_writing_model(redaction: settings.Writing, demande: ModelRequest) -> ModelsInfo:
        """The model a writing is made with, from now on (what is done keeps its own)."""
        conn = connect(data)
        try:
            settings.set_writing_model(conn, redaction, demande.model)
        finally:
            conn.close()
        return models()

    # -- recording (step 6, ADR 0005) ---------------------------------------------------

    @app.get("/api/micros")
    def microphones() -> list[capture.InputDevice]:
        try:
            return recorder.list_devices()
        except capture.RecordingError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except Exception as exc:  # PortAudio could not list them: said, the cause logged
            log.exception("listing the microphones")
            raise HTTPException(
                status_code=503, detail="Les micros n'ont pas pu être listés."
            ) from exc

    @app.get("/api/alimentation")
    def power() -> PowerInfo:
        return PowerInfo(on_battery=capture.on_battery())

    @app.get("/api/enregistrement")
    def recording() -> capture.RecordingState | None:
        return recorder.state()

    @app.post("/api/enregistrement", status_code=201)
    def start_recording(demande: RecordingRequest) -> capture.RecordingState:
        conn = connect(data)
        try:
            recorder.reminders = reminders.for_recording(conn)
        finally:
            conn.close()
        return recorder.start(
            space_id=demande.espace,
            project_id=demande.projet,
            attendee_ids=demande.presents,
            unnamed_attendees=demande.non_nommes,
            device_index=demande.micro,
            extra_device_indexes=demande.micros_en_plus,
            system=demande.son_ordinateur,
            language=_language(demande.langue),
        )

    @app.post("/api/enregistrement/son-ordinateur")
    def mute_system_sound(demande: MuteRequest) -> capture.RecordingState:
        return recorder.mute_system(demande.coupe)

    @app.post("/api/enregistrement/pistes/{source_id}/coupe")
    def mute_track(source_id: str, demande: MuteRequest) -> capture.RecordingState:
        """One track cut or back: `ref` (the main microphone), `mic2`…, `system`."""
        return recorder.mute(source_id, demande.coupe)

    @app.post("/api/enregistrement/pistes/{source_id}/retirer")
    def remove_microphone(source_id: str) -> capture.RecordingState:
        """A microphone added, taken off now: its file is kept with the session."""
        return recorder.remove_microphone(source_id)

    @app.post("/api/enregistrement/micros/coupe")
    def mute_microphones(demande: MuteRequest) -> capture.RecordingState:
        """Every microphone cut or back at once; the computer's sound keeps its own."""
        return recorder.mute_microphones(demande.coupe)

    @app.post("/api/enregistrement/micros")
    def add_microphone(demande: AddMicrophoneRequest) -> capture.RecordingState:
        return recorder.add_microphone(demande.micro)

    @app.post("/api/enregistrement/pause")
    def pause_recording() -> capture.RecordingState:
        return recorder.pause()

    # « Arrêter » on the recording screen (ADR 0058): paused at once, stopped a moment later
    # unless taken back, by the service, so that it stops even if the page is closed.
    def _stop_and_wake() -> capture.StopResult:
        stopped = recorder.stop(profile=_default_engine())
        if processor is not None and stopped.processing:
            processor.wake()
        return stopped

    delayed = stopping.DelayedStop(_stop_and_wake, STOP_DELAY_S)
    app.state.delayed_stop = delayed

    @app.post("/api/enregistrement/reprise")
    def resume_recording() -> capture.RecordingState:
        if not delayed.cancel():
            raise HTTPException(status_code=409, detail="L'arrêt est déjà en cours.")
        return recorder.resume()

    @app.post("/api/enregistrement/arret")
    def stop_recording() -> capture.StopResult:
        return delayed.stop_now()

    @app.post("/api/enregistrement/arret-differe")
    def stop_recording_soon() -> StopSoon:
        """Paused now, stopped in `STOP_DELAY_S` unless taken back: « Reprendre » for a
        slip. Says when, so that the page counts down to the service's time."""
        state = recorder.pause()
        delayed.schedule()
        return StopSoon(state=state, delay_s=delayed.delay_s)

    @app.post("/api/enregistrement/arret-annule")
    def cancel_stop() -> capture.RecordingState:
        """The stop taken back, the recording left paused (it was paused before)."""
        if not delayed.cancel():
            raise HTTPException(status_code=409, detail="L'arrêt est déjà en cours.")
        state = recorder.state()
        if state is None:
            raise HTTPException(status_code=409, detail="L'enregistrement est déjà arrêté.")
        return state

    @app.get("/api/enregistrement/arret")
    def last_stop() -> stopping.StopOutcome:
        """How the last stop went: under way, done (where to go, what to say), or failed."""
        return delayed.outcome()

    @app.post("/api/enregistrement/marqueurs", status_code=201)
    def mark(demande: MarkerRequest) -> capture.RecordingState:
        return recorder.mark(demande.kind, demande.at_s)

    @app.post("/api/enregistrement/marqueurs/{marker_id}/retirer")
    def unmark(marker_id: int) -> capture.RecordingState:
        return recorder.take_back("marker", marker_id)

    @app.post("/api/enregistrement/notes", status_code=201)
    def timed_note(demande: TimedNoteRequest) -> capture.RecordingState:
        return recorder.note(demande.text, demande.at_s)

    @app.post("/api/enregistrement/notes/{note_id}/retirer")
    def unnote(note_id: int) -> capture.RecordingState:
        return recorder.take_back("note", note_id)

    @app.get("/api/enregistrement/niveaux")
    async def recording_levels() -> StreamingResponse:
        """The state ten times a second while recording (server-sent events), for the meter;
        the stream ends with the recording."""

        async def events() -> AsyncGenerator[str]:
            while (state := recorder.state()) is not None:
                yield f"data: {state.model_dump_json()}\n\n"
                await asyncio.sleep(0.1)
            yield "event: fin\ndata: {}\n\n"

        return StreamingResponse(events(), media_type="text/event-stream")

    @app.post("/api/seances/{session_id}/traiter", status_code=202)
    def process_session(session_id: str) -> sessions.Session:
        """Start the processing a recording left waiting (stopped on battery, or repaired)."""
        sessions.start_processing(data, session_id, profile=_default_engine())
        if processor is not None:
            processor.wake()
        session = sessions.get_session(data, session_id)
        assert session is not None
        return session

    @app.get("/api/actions")
    def list_actions() -> list[actions.ActionInfo]:
        with _db() as conn:
            return actions.list_actions(conn)

    @app.post("/api/actions", status_code=201)
    def create_action(demande: ActionRequest) -> actions.ActionInfo:
        with _db() as conn:
            return actions.create(conn, demande.name, demande.description, demande.prompt)

    @app.put("/api/actions/{ref}")
    def update_action(ref: str, demande: ActionRequest) -> actions.ActionInfo:
        with _db() as conn:
            return actions.update(conn, ref, demande.name, demande.description, demande.prompt)

    @app.post("/api/actions/{ref}/restaurer")
    def restore_action(ref: str) -> actions.ActionInfo:
        with _db() as conn:
            return actions.restore(conn, ref)

    @app.post("/api/actions/{ref}/dupliquer", status_code=201)
    def duplicate_action(ref: str) -> actions.ActionInfo:
        with _db() as conn:
            return actions.duplicate(conn, ref)

    @app.post("/api/actions/{ref}/archiver", status_code=204)
    def archive_action(ref: str) -> Response:
        with _db() as conn:
            actions.archive(conn, ref)
        return Response(status_code=204)

    @app.get("/api/seances/{session_id}/notes")
    def session_notes(session_id: str) -> notes.Note | None:
        with _db() as conn:
            return notes.after_session(conn, session_id)

    @app.put("/api/seances/{session_id}/notes")
    def write_notes(session_id: str, demande: NoteRequest) -> notes.Note:
        with _db() as conn:
            return notes.set_after_session(conn, session_id, demande.text)

    @app.get("/api/seances/{session_id}/resumes")
    def generations(session_id: str) -> summaries.Generations:
        return summaries.list_generations(data, session_id)

    @app.post("/api/seances/{session_id}/resumes", status_code=202)
    def request_generation(session_id: str, demande: GenerationRequest) -> summaries.Generations:
        _check_action(data, demande.action_ref)
        if corrections.build_view(data, session_id) is None:
            raise HTTPException(status_code=409, detail="Le transcript n'est pas encore prêt.")
        conn = connect(data)
        try:
            writing = settings.writing_of(demande.action_ref)
            if demande.model:
                # Chosen by hand: it becomes this writing's model (ADR 0022, 0039).
                settings.set_writing_model(conn, writing, demande.model)
            model = demande.model or settings.writing_model(conn, writing)
            with conn:
                jobs.enqueue_generation(
                    conn, session_id, action_ref=demande.action_ref, model=model
                )
        finally:
            conn.close()
        if processor is not None:
            processor.wake()
        return summaries.list_generations(data, session_id)

    @app.post("/api/seances/{session_id}/resumes/{generation_id}/revenir")
    def restore_generation(session_id: str, generation_id: int) -> summaries.Generations:
        """« Revenir à la version d'avant », once (ADR 0060)."""
        try:
            return summaries.restore_previous(data, session_id, generation_id)
        except KeyError:
            raise HTTPException(status_code=404, detail="Résumé introuvable.") from None
        except summaries.RestoreError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from None

    @app.get("/api/seances/{session_id}/chapitres")
    def phases(session_id: str) -> summaries.PhasesStatus:
        return summaries.phases_status(data, session_id)

    @app.post("/api/seances/{session_id}/chapitres", status_code=202)
    def detect_phases(session_id: str) -> summaries.PhasesStatus:
        """Detect the chapters again (the user's changes to them stay in force)."""
        if corrections.build_view(data, session_id) is None:
            raise HTTPException(status_code=409, detail="Le transcript n'est pas encore prêt.")
        conn = connect(data)
        try:
            with conn:
                jobs.enqueue_generation(
                    conn,
                    session_id,
                    action_ref=PHASES_REF,
                    model=settings.writing_model(conn, "chapitres"),
                )
        finally:
            conn.close()
        if processor is not None:
            processor.wake()
        return summaries.phases_status(data, session_id)

    @app.get("/api/seances/{session_id}/resumes/{generation_id}/prompts")
    def generation_prompts(session_id: str, generation_id: int) -> PlainTextResponse:
        try:
            return PlainTextResponse(summaries.prompts_of(data, session_id, generation_id))
        except KeyError as exc:
            raise _not_found("Résumé introuvable.") from exc

    @app.patch("/api/seances/{session_id}")
    def rename_session(session_id: str, demande: TitleRequest) -> sessions.Session:
        if sessions.get_session(data, session_id) is None:
            raise _not_found("Séance introuvable.")
        try:
            summaries.set_title(data, session_id, demande.title)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        session = sessions.get_session(data, session_id)
        assert session is not None
        return session

    @app.patch("/api/espaces/{space_id}")
    def update_space(space_id: int, demande: SpaceRequest) -> spaces.Space:
        return spaces.update_space(
            data,
            space_id,
            name=demande.name,
            voice_recognition=demande.voice_recognition,
            theatre=demande.theatre,
            archived=demande.archived,
            connector_access=demande.connector_access,
            connector_names=demande.connector_names,
            voice_recognition_offered=demande.voice_recognition_offered,
            language=_language(demande.language),
        )

    @app.get("/api/espaces/{space_id}/voix-connues")
    def known_voices(space_id: int) -> voices.KnownVoices:
        """The people whose voice the space knows, from the namings confirmed (ADR 0057)."""
        return voices.known(data, space_id)

    @app.get("/api/espaces/{space_id}/personnes")
    def list_people(space_id: int) -> list[spaces.Person]:
        return spaces.list_people(data, space_id)

    @app.post("/api/espaces/{space_id}/personnes", status_code=201)
    def add_person(space_id: int, demande: PersonRequest) -> spaces.Person:
        return spaces.add_person(
            data,
            space_id,
            kind=demande.kind or "member",
            name=demande.name or "",
            role=demande.role,
        )

    @app.patch("/api/personnes/{person_id}")
    def update_person(person_id: int, demande: PersonRequest) -> spaces.Person:
        return spaces.update_person(
            data,
            person_id,
            name=demande.name,
            role=demande.role,
            kind=demande.kind,
            archived=demande.archived,
        )

    @app.get("/api/espaces/{space_id}/glossaire")
    def list_glossary(space_id: int) -> list[spaces.GlossaryEntry]:
        return spaces.list_glossary(data, space_id)

    @app.post("/api/espaces/{space_id}/glossaire", status_code=201)
    def add_entry(space_id: int, demande: GlossaryRequest) -> spaces.GlossaryEntry:
        return spaces.add_entry(
            data,
            space_id,
            term=demande.term or "",
            category=demande.category,
            variants=demande.variants,
        )

    @app.post("/api/espaces/{space_id}/glossaire/lot/apercu")
    def preview_terms(space_id: int, demande: TermsRequest) -> glossary_lists.Preview:
        """Typed or pasted terms: those already there are shown apart."""
        return glossary_lists.preview(data, space_id, glossary_lists.from_text(demande.texte))

    @app.post("/api/espaces/{space_id}/glossaire/lot", status_code=201)
    def add_terms(space_id: int, demande: TermsRequest) -> glossary_lists.Added:
        return glossary_lists.add(data, space_id, glossary_lists.from_text(demande.texte))

    async def _read_list(
        fichier: UploadFile,
    ) -> tuple[list[glossary_lists.Line], list[glossary_lists.Unreadable]]:
        name = (fichier.filename or "").lower()
        read = (
            glossary_lists.from_csv
            if name.endswith(".csv")
            else glossary_lists.from_xlsx
            if name.endswith(".xlsx")
            else None
        )
        if read is None:
            raise HTTPException(
                status_code=422, detail="Coulisses lit les fichiers Excel (.xlsx) et CSV."
            )
        raw = await fichier.read(glossary_lists.MAX_FILE_BYTES + 1)
        return read(raw)

    @app.post("/api/espaces/{space_id}/glossaire/import/apercu")
    async def preview_list(
        space_id: int, fichier: Annotated[UploadFile, File()]
    ) -> glossary_lists.Preview:
        """« À ajouter », « À compléter », « Déjà là », « Illisibles », before anything is added."""
        lines, unreadable = await _read_list(fichier)
        return glossary_lists.preview(data, space_id, lines, unreadable)

    @app.post("/api/espaces/{space_id}/glossaire/import", status_code=201)
    async def import_list(
        space_id: int, fichier: Annotated[UploadFile, File()]
    ) -> glossary_lists.Added:
        lines, unreadable = await _read_list(fichier)
        return glossary_lists.add(data, space_id, lines, unreadable)

    @app.post("/api/espaces/{space_id}/glossaire/annuler-ajout", status_code=204)
    def undo_terms(space_id: int, demande: UndoTermsRequest) -> None:
        """« Annuler » after an addition: the terms and the wrong spellings it added go."""
        if not demande.entrees and not demande.completes:
            raise HTTPException(status_code=422, detail="Rien à annuler.")
        glossary_lists.undo_add(data, space_id, demande.entrees, demande.completes)

    @app.get("/api/glossaire/modele.csv")
    def glossary_template() -> Response:
        return Response(
            content=glossary_lists.TEMPLATE_CSV.encode("utf-8-sig"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="glossaire-modele.csv"'},
        )

    @app.get("/api/glossaire/modele.xlsx")
    def glossary_template_xlsx() -> Response:
        return Response(
            content=glossary_lists.template_xlsx(),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": 'attachment; filename="glossaire-modele.xlsx"'},
        )

    @app.patch("/api/glossaire/{entry_id}")
    def update_entry(entry_id: int, demande: GlossaryRequest) -> spaces.GlossaryEntry:
        return spaces.update_entry(
            data,
            entry_id,
            term=demande.term,
            category=demande.category,
            variants=demande.variants,
            archived=demande.archived,
        )

    @app.get("/api/seances/{session_id}/audio")
    def audio(session_id: str) -> FileResponse:
        if sessions.get_session(data, session_id) is None:
            raise _not_found("Séance introuvable.")
        # Checked first: after a removal, nothing is prepared again (ADR 0029).
        status = retention.audio_status(data, session_id)
        if status.state == "removed":
            raise _not_found("L'audio de cette séance a été supprimé.")
        # With the computer's sound, its listening mix once made (ADR 0032, 0037).
        path = lossless.heard_path(data, session_id)
        if path is None:
            raise _not_found("Séance introuvable.")
        if not path.is_file():
            raise _not_found(
                "L'enregistrement est introuvable dans le dossier de la séance. "
                "A-t-il été déplacé ou supprimé dans le Finder ?"
            )
        # A track kept in FLAC, in an MP4 where the player seeks exactly (ADR 0046, 0074).
        media_type = (
            lossless.media_type(path)
            or mimetypes.guess_type(path.name)[0]
            or "application/octet-stream"
        )
        return FileResponse(path, media_type=media_type)

    # -- projects, search, export to a folder (step 8, ADR 0030) -----------------------

    @app.get("/api/projets")
    def list_projects() -> list[projects.Project]:
        return projects.list_projects(data)

    @app.post("/api/espaces/{space_id}/projets", status_code=201)
    def create_project(space_id: int, demande: ProjectRequest) -> projects.Project:
        return projects.create(data, space_id, demande.name or "")

    @app.patch("/api/projets/{project_id}")
    def update_project(project_id: int, demande: ProjectRequest) -> projects.Project:
        return projects.update(data, project_id, name=demande.name, archived=demande.archived)

    @app.put("/api/seances/{session_id}/projet")
    def set_session_project(session_id: str, demande: SessionProjectRequest) -> sessions.Session:
        projects.set_session_project(data, session_id, demande.projet)
        session = sessions.get_session(data, session_id)
        assert session is not None
        return session

    @app.put("/api/seances/projet")
    def set_sessions_project(demande: SessionsProjectRequest) -> list[sessions.Session]:
        """« Déplacer vers… » several sessions at once."""
        projects.set_sessions_project(data, demande.seances, demande.projet)
        return [s for s in sessions.list_sessions(data) if s.id in set(demande.seances)]

    @app.get("/api/recherche")
    def search_sessions(q: str = "") -> search.Results:
        return search.search(data, q)

    @app.get("/api/export")
    def export_folder() -> exports.ExportFolder:
        conn = connect(data)
        try:
            return exports.get_folder(conn)
        finally:
            conn.close()

    @app.put("/api/export")
    def set_export_folder(demande: ExportFolderRequest) -> exports.ExportFolder:
        conn = connect(data)
        try:
            return exports.set_folder(conn, demande.dossier)
        finally:
            conn.close()

    @app.post("/api/export/choisir")
    def choose_export_folder() -> exports.ExportFolder:
        """The Finder's window to choose the folder; cancelled, nothing changes."""
        chosen = exports.choose_folder()
        conn = connect(data)
        try:
            return exports.set_folder(conn, chosen) if chosen else exports.get_folder(conn)
        finally:
            conn.close()

    @app.post("/api/seances/{session_id}/exporter")
    def export_session(session_id: str, demande: ExportRequest) -> Exported:
        """Word, PDF or Markdown, in the export folder or where macOS's « Enregistrer »
        window says (ADR 0098). `fichier` null: the window was cancelled, nothing written."""
        try:
            path, written = exports.export(
                data,
                session_id,
                summary=demande.contenu in ("resume", "tout"),
                transcript=demande.contenu in ("transcript", "tout"),
                generation_id=demande.resume,
                fmt=demande.format,
                where=demande.ou,
                replace=demande.remplacer,
            )
        except exports.FileExistsInFolderError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return Exported(fichier=path, resume=written)

    @app.post("/api/montrer")
    def show_in_finder(demande: ShowRequest) -> None:
        """« Montrer dans le Finder »: only a file an export just wrote."""
        exports.show(demande.fichier)

    # -- keeping the audio, deleting (step 9, ADR 0029) --------------------------------

    def _retention_info() -> RetentionInfo:
        conn = connect(data)
        try:
            settings_now = retention.get_settings(conn)
        finally:
            conn.close()
        return RetentionInfo(
            settings=settings_now,
            coming=retention.coming(data),
            journal=retention.journal(data),
            backups=retention.backups(data),
            problems=watcher.problems if watcher is not None else [],
        )

    @app.get("/api/reglages/rappels")
    def recording_reminders() -> reminders.Reminders:
        conn = connect(data)
        try:
            return reminders.get(conn)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        finally:
            conn.close()

    @app.put("/api/reglages/rappels")
    def set_recording_reminders(demande: reminders.Reminders) -> reminders.Reminders:
        """After how long a recording reminds the user (ADR 0054); a recording that runs
        follows the new values at once."""
        conn = connect(data)
        try:
            reminders.put(conn, demande)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        finally:
            conn.close()
        recorder.reminders = demande
        return demande

    @app.get("/api/conservation")
    def retention_info() -> RetentionInfo:
        return _retention_info()

    @app.put("/api/conservation")
    def set_retention(demande: RetentionRequest) -> RetentionInfo:
        conn = connect(data)
        try:
            retention.set_settings(conn, demande.retention_days, demande.notice_days)
        finally:
            conn.close()
        if watcher is not None:
            # Announced at once with the new delays; a failed check is said, the settings
            # are saved all the same.
            try:
                watcher.run_once()
            except Exception as exc:
                log.exception("retention check after a change of settings")
                watcher.problems = [f"La vérification de la conservation a échoué : {exc}"]
        return _retention_info()

    @app.get("/api/conservation/avis")
    def purge_alert() -> PurgeAlertToShow:
        """The notification the app in the Dock shows; a service alone keeps it to show."""
        return PurgeAlertToShow(alert=retention.purge_alert(data))

    @app.post("/api/conservation/avis/montre", status_code=204)
    def purge_alert_shown(demande: AlertShownRequest) -> None:
        try:
            retention.purge_alert_shown(data, demande.key)
        except ValueError as exc:
            log.warning("purge alert: %s", exc)
            raise HTTPException(status_code=422, detail="Cet avis n'existe pas.") from exc

    def _session_now(session_id: str) -> sessions.Session:
        session = sessions.get_session(data, session_id)
        if session is None:
            raise _not_found("Séance introuvable.")
        return session

    @app.put("/api/seances/{session_id}/garder-audio")
    def keep_audio(session_id: str, demande: KeepAudioRequest) -> sessions.Session:
        retention.keep_audio(data, session_id, demande.keep)
        return _session_now(session_id)

    @app.post("/api/seances/{session_id}/prolonger")
    def extend_audio(session_id: str) -> sessions.Session:
        retention.extend(data, session_id)
        return _session_now(session_id)

    @app.post("/api/seances/{session_id}/supprimer-audio")
    def remove_audio(session_id: str) -> AudioRemoved:
        left = retention.remove_audio(data, session_id, "audio_deletion")
        return AudioRemoved(session=_session_now(session_id), problems=left)

    @app.delete("/api/seances/{session_id}")
    def delete_session(session_id: str) -> Deleted:
        """Its processing, if any, is stopped first (a file imported by mistake): the
        interface asks before."""
        if processor is not None and processor.stop_processing(session_id) == "stopping":
            raise HTTPException(
                status_code=409,
                detail="L'arrêt du traitement prend plus de temps que prévu : réessayez dans "
                "un instant. La séance n'est pas supprimée.",
            )
        return Deleted(problems=retention.delete_session(data, session_id))

    # -- the assistants' connector (ADR 0065, docs/produit/contrat-connecteur.md) ------
    # What the bridge reads: GET only, the rules applied here (closed, spaces, names).

    def connector_gate(request: Request) -> None:
        """Before anything else, its parameters' types included (contract §1): closed, 403.
        Read by the bridge only, never by a web page: these reads write the journal, and
        a page could fill it without reading the answers (ADR 0043)."""
        fetched = request.headers.get("sec-fetch-site")
        if "origin" in request.headers or (fetched is not None and fetched != "none"):
            raise HTTPException(status_code=403, detail="Le connecteur ne se lit que par son pont.")
        with _db() as conn:
            connector.check_open(conn)

    @app.api_route("/api/connecteur/{rest:path}", methods=["HEAD"], include_in_schema=False)
    def connector_head(rest: str) -> None:
        """Only GET reads the connector (contract §1), HEAD included in the refusal."""
        raise HTTPException(status_code=405, detail="Le connecteur ne se lit qu'en GET.")

    @app.get("/api/connecteur/seances", dependencies=[Depends(connector_gate)])
    def connector_sessions(
        espace: str | None = None,
        projet: str | None = None,
        depuis: str | None = None,
        jusqu_a: str | None = None,
        limite: int = 30,
        apres: str | None = None,
    ) -> connector.SessionList:
        return connector.list_sessions(
            data,
            space=espace,
            project=projet,
            since=depuis,
            until=jusqu_a,
            limit=limite,
            after=apres,
        )

    @app.get("/api/connecteur/recherche", dependencies=[Depends(connector_gate)])
    def connector_search(
        q: str = "",
        espace: str | None = None,
        projet: str | None = None,
        depuis: str | None = None,
        jusqu_a: str | None = None,
        limite: int = 10,
        apres: str | None = None,
    ) -> connector.SearchResults:
        return connector.find(
            data,
            q,
            space=espace,
            project=projet,
            since=depuis,
            until=jusqu_a,
            limit=limite,
            after=apres,
        )

    @app.get("/api/connecteur/espaces", dependencies=[Depends(connector_gate)])
    def connector_spaces() -> connector.SpaceList:
        return connector.list_spaces(data)

    @app.get("/api/connecteur/seances/{session_id}", dependencies=[Depends(connector_gate)])
    def connector_session(session_id: str) -> connector.SessionRead:
        return connector.read_session(data, session_id, profile=profile)

    @app.get(
        "/api/connecteur/seances/{session_id}/transcript", dependencies=[Depends(connector_gate)]
    )
    def connector_transcript(
        session_id: str,
        chapitre: int | None = None,
        depuis: int | None = None,
        nombre: int = connector.DEFAULT_TURNS,
        vue: str | None = None,
        voix: str | None = None,
    ) -> connector.TranscriptPart:
        return connector.read_transcript(
            data,
            session_id,
            profile=profile,
            phase=chapitre,
            since=depuis,
            count=nombre,
            view_key=vue,
            speaker=voix,
        )

    @app.get(
        "/api/connecteur/seances/{session_id}/resumes/{generation_id}",
        dependencies=[Depends(connector_gate)],
    )
    def connector_generation(session_id: str, generation_id: int) -> connector.GenerationRead:
        return connector.read_generation(data, session_id, generation_id)

    # The « Connecteur » tab of the settings: answers whether open or closed.

    @app.get("/api/reglages/connecteur")
    def connector_settings() -> connector.ConnectorSettings:
        return connector.settings_info(data, dev=dev)

    @app.put("/api/reglages/connecteur")
    def set_connector(demande: ConnectorRequest) -> connector.ConnectorSettings:
        with _db() as conn:
            connector.set_open(conn, demande.open)
        return connector.settings_info(data, dev=dev)

    @app.post("/api/reglages/connecteur/extension/ouvrir", status_code=204)
    def open_extension() -> None:
        """The extension for Claude Desktop opened by its default application: only the
        file the service knows, never a path given."""
        mcpb = connector.settings_info(data, dev=dev).mcpb
        if mcpb is None:
            raise _not_found("L'extension pour Claude Desktop n'est pas encore là.")
        try:
            _open_file(mcpb)
        except (OSError, subprocess.SubprocessError) as exc:
            log.warning("opening %s: %s", mcpb, exc)
            raise HTTPException(
                status_code=422,
                detail="Claude Desktop n'a pas pu ouvrir l'extension : est-il installé ?",
            ) from exc

    @app.get("/api/reglages/connecteur/journal")
    def connector_journal(limite: int = 50, avant: int | None = None) -> connector.Journal:
        return connector.journal(data, limit=limite, before=avant)

    _mount_interface(app, web_dir)
    return app


def _open_file(path: str) -> None:
    """A file opened by its default application (the extension: Claude Desktop)."""
    subprocess.run(["open", path], check=True, timeout=10, capture_output=True)


def _check_action(data: DataDir, ref: str) -> None:
    if ref in (TITLE_REF, PHASES_REF):
        return  # the title and the chapters can be made again too
    conn = connect(data)
    try:
        actions.get_action(conn, ref)  # NotFoundError: 404, with its message
    finally:
        conn.close()


def _corrected(data: DataDir, session_id: str) -> corrections.CorrectedView:
    try:
        view = corrections.build_view(data, session_id)
    except RunNotSucceededError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise _not_found(
            "Le résultat du traitement est introuvable. "
            "A-t-il été déplacé ou supprimé dans le Finder ?"
        ) from exc
    if view is None:
        raise _not_found("Le transcript n'est pas encore prêt.")
    return view


def _refused_for_too_few_voices(data: DataDir, session_id: str, job_id: int) -> bool:
    """Whether the job's latest diarization failed with `too_few_speakers` (engine code)."""
    conn = connect(data)
    try:
        row = conn.execute(
            "SELECT id, status FROM run WHERE job_id = ? AND stage = 'diarize'"
            " ORDER BY created_at DESC, rowid DESC LIMIT 1",
            (job_id,),
        ).fetchone()
    finally:
        conn.close()
    if row is None or row["status"] != "failed":
        return False
    folder = data.run_dir(session_id, row["id"])
    prov = read_provenance(folder) if folder.is_dir() else None
    return (
        prov is not None
        and prov.error is not None
        and prov.error.code == ErrorCode.TOO_FEW_SPEAKERS
    )


def _run_folder(data: DataDir, session_id: str, run_id: str) -> Path:
    conn = connect(data)
    try:
        row: sqlite3.Row | None = conn.execute(
            "SELECT id FROM run WHERE id = ? AND session_id = ?", (run_id, session_id)
        ).fetchone()
    finally:
        conn.close()
    if row is None:
        raise _not_found("Exécution introuvable.")
    folder = data.run_dir(session_id, run_id)
    if not folder.is_dir():
        raise _not_found(
            f"Le dossier de l'exécution est introuvable ({folder}). "
            "A-t-il été déplacé ou supprimé dans le Finder ?"
        )
    return folder


_NOT_BUILT = """<!doctype html><html lang="fr"><meta charset="utf-8"><title>Coulisses</title>
<body style="font-family: -apple-system, sans-serif; padding: 3rem; max-width: 40rem">
<h1>L'interface n'est pas construite</h1>
<p>Construisez-la une fois : <code>cd web &amp;&amp; npm install &amp;&amp; npm run build</code>,
puis rechargez cette page. L'API répond déjà sur <code>/api/etat</code>.</p></body></html>"""


class _Interface(StaticFiles):
    """The built interface. The page is checked again at each load, so that a new build is
    seen on the next reload; its scripts and styles carry a hash in their name."""

    def file_response(self, *args: Any, **kwargs: Any) -> Response:
        response = super().file_response(*args, **kwargs)
        if response.media_type == "text/html":
            response.headers["Cache-Control"] = "no-cache"
        return response


def _mount_interface(app: FastAPI, web_dir: Path | None) -> None:
    if web_dir is not None and (web_dir / "index.html").is_file():
        app.mount("/", _Interface(directory=web_dir, html=True), name="interface")
        return

    @app.get("/", response_class=HTMLResponse)
    def not_built() -> str:
        return _NOT_BUILT

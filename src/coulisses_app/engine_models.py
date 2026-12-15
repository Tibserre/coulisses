"""The engine's models and environments, for the « Modèles » section of the settings (spec
§7.12; engine ADR 0035, app ADR 0036).

Reading never touches the network. A download, or an environment's install, is an explicit
action of the user (the one exception to P1): it runs in the background, one at a time per
model, its progress followed by the interface, stoppable; every one is stopped when the
service stops (`stop_downloads`). The engine's errors are said in French, by their code.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from coulisses.api import (
    Catalog,
    DownloadProgress,
    Inventory,
    ModelActionCode,
    ModelActionError,
    ProductProfile,
    Readiness,
    catalog,
    download,
    install_bundled,
    install_environment,
    installed,
    product_profiles,
    readiness,
    remove,
    remove_environment,
    stop_downloads,
)
from pydantic import BaseModel

from coulisses_app.bundle import Resources
from coulisses_app.spaces import SpaceError

log = logging.getLogger(__name__)

Kind = Literal["model", "environment"]


class ModelsError(SpaceError):
    """An action on a model that cannot be done; the message is shown to the user."""


class ModelAction(BaseModel):
    """A download or an install, running or just over (not a `job`: those are a
    session's)."""

    kind: Kind
    name: str
    state: Literal["running", "done", "failed", "cancelled"]
    done_bytes: int = 0
    total_bytes: int | None = None
    """None while unknown (an environment's install never knows it)."""
    error: str | None = None
    """Said in French, by the engine's code."""
    code: str | None = None
    detail: str | None = None
    """The engine's own message (developer mode)."""
    terms_url: str | None = None
    """For `terms_required`: the page where its terms are accepted."""
    started_at: datetime
    finished_at: datetime | None = None
    from_app: bool = False
    """Installed from its copy shipped with the application, without the network (engine
    ADR 0081), not downloaded."""


class ModelsView(BaseModel):
    catalog: Catalog
    inventory: Inventory
    readiness: Readiness
    actions: list[ModelAction]


def _gb(value: Any) -> str:
    return f"{int(value) / 1e9:.1f}".replace(".", ",") if isinstance(value, int) else "?"


def said(error: ModelActionError) -> str:
    """The engine's error, in French (its message, in English, stays in `detail`)."""
    details: dict[str, Any] = dict(getattr(error, "details", {}) or {})
    # An environment's own words: the codes are shared with the models.
    environment = "environment" in details and "model" not in details
    if environment and error.code == ModelActionCode.UNKNOWN_MODEL:
        return "Cet environnement est inconnu du moteur, ou hors de son dossier."
    if environment and error.code == ModelActionCode.NOT_INSTALLED:
        return "Cet environnement n'est plus là : rien à supprimer."
    if environment and error.code == ModelActionCode.IN_USE:
        return (
            "Cet environnement est en cours d'installation, ou un traitement en cours "
            "l'utilise : attendez qu'il se termine."
        )
    match error.code:
        case ModelActionCode.UNKNOWN_MODEL:
            return "Ce modèle n'est pas dans le catalogue du moteur."
        case ModelActionCode.ALREADY_INSTALLED:
            return "C'est déjà installé."
        case ModelActionCode.NOT_INSTALLED:
            return "Ce modèle n'est pas installé : rien à supprimer."
        case ModelActionCode.NO_SPACE:
            return (
                f"Pas assez de place sur le disque : il faut "
                f"{_gb(details.get('needed_bytes'))} Go, il en reste "
                f"{_gb(details.get('free_bytes'))} Go."
            )
        case ModelActionCode.NETWORK:
            return (
                "La source n'a pas pu être jointe. Vérifiez la connexion, puis relancez : le "
                "téléchargement reprendra là où il s'est arrêté."
            )
        case ModelActionCode.TERMS_REQUIRED:
            return (
                "Ce modèle demande d'accepter ses conditions sur sa page avant d'être téléchargé."
            )
        case ModelActionCode.INTEGRITY:
            return (
                "Des fichiers manquent après le téléchargement. Relancez : ce qui est déjà là est "
                "gardé."
            )
        case ModelActionCode.CANCELLED:
            return "Arrêté. Relancez pour reprendre là où il s'est arrêté."
        case ModelActionCode.IN_USE:
            return (
                "Ce modèle est déjà en cours de téléchargement, ou un traitement en cours "
                "l'utilise : attendez qu'il se termine."
            )
        case ModelActionCode.CURRENT_ENVIRONMENT:
            return "C'est l'environnement que le traitement utilise : il ne peut pas être supprimé."
        case ModelActionCode.TOOL_MISSING:
            return "uv est introuvable : il faut l'installer pour préparer cet environnement."
        case _:
            return "L'opération a échoué (le détail est dans le journal du service)."


class EngineModels:
    """The models' section of the service. The engine's functions are given in tests."""

    def __init__(
        self,
        profile: str,
        *,
        root: Path | None = None,
        read_catalog: Callable[[], Catalog] = catalog,
        read_installed: Callable[..., Inventory] = installed,
        read_readiness: Callable[..., Readiness] = readiness,
        read_products: Callable[[], tuple[ProductProfile, ...]] = product_profiles,
        fetch: Callable[..., Any] = download,
        install: Callable[..., Any] = install_environment,
        discard: Callable[..., None] = remove,
        discard_environment: Callable[[str | Path], None] = remove_environment,
        stop_all: Callable[[], None] = stop_downloads,
        bundled: Callable[[str], Path | None] | None = None,
        install_from_app: Callable[..., Any] = install_bundled,
    ) -> None:
        """`bundled(key)`: the folder of a model's copy shipped with the application, or
        None (`Resources.bundled_model` by default)."""
        self.profile = profile
        self._root = root
        self._catalog = read_catalog
        self._installed = read_installed
        self._readiness = read_readiness
        self.products = read_products
        """The engines offered to the user, the shipped default first (ADR 0100)."""
        self._fetch = fetch
        self._install = install
        self._discard = discard
        self._discard_environment = discard_environment
        self._stop_all = stop_all
        self._bundled = bundled or Resources.from_env().bundled_model
        self._install_from_app = install_from_app
        self._lock = threading.Lock()
        self._tasks: dict[tuple[Kind, str], ModelAction] = {}
        self._cancels: dict[tuple[Kind, str], threading.Event] = {}
        self._threads: list[threading.Thread] = []
        self.after_install: Callable[[], None] | None = None
        """Called once a model is installed: what waited for it may start (ADR 0072)."""

    @property
    def root(self) -> Path | None:
        """Where the models are; None: the engine's default folder."""
        return self._root

    # -- reading ------------------------------------------------------------------------

    def catalog(self) -> Catalog:
        return self._catalog()

    def inventory(self) -> Inventory:
        """What is on disk, measured (about a second)."""
        return self._installed(root=self._root)

    def view(self, profile: str | None = None) -> ModelsView:
        """Everything the section shows (measures the sizes on disk: about a second), for
        this engine (the shipped one by default)."""
        return ModelsView(
            catalog=self._catalog(),
            inventory=self._installed(root=self._root),
            readiness=self.ready(profile),
            actions=self.actions(),
        )

    def actions(self) -> list[ModelAction]:
        with self._lock:
            return [t.model_copy() for t in self._tasks.values()]

    def ready(self, profile: str | None = None) -> Readiness:
        return self._readiness(profile or self.profile, root=self._root)

    # -- actions ------------------------------------------------------------------------

    def start(self, kind: Kind, name: str) -> ModelAction:
        """A download (a model of the catalog) or an install (an environment), in the
        background. Asked by the user only. A model shipped with the application is installed
        from its copy there instead, without the network (engine ADR 0081)."""
        key = (kind, name)
        source = self._shipped_copy(name) if kind == "model" else None
        with self._lock:
            running = self._tasks.get(key)
            if running is not None and running.state == "running":
                raise ModelsError("C'est déjà en cours.")
            task = ModelAction(
                kind=kind,
                name=name,
                state="running",
                started_at=datetime.now(UTC),
                from_app=source is not None,
            )
            cancel = threading.Event()
            self._tasks[key] = task
            self._cancels[key] = cancel
        thread = threading.Thread(
            target=self._run, args=(key, cancel, source), name=f"{kind}-{name}", daemon=True
        )
        with self._lock:
            self._threads = [t for t in self._threads if t.is_alive()] + [thread]
        thread.start()
        return task.model_copy()

    def _shipped_copy(self, name: str) -> Path | None:
        """The copy of a model shipped with the application, to install from; None: it is
        downloaded (not shipped, or from the repository). From the .app, a shipped model
        whose copy is missing is refused, said: never a download in its place (P1, P8)."""
        source = self._bundled(name)
        if source is None:
            return None  # from the repository: downloaded as before
        if source.is_dir():
            return source
        if any(m.key == name and m.bundled for m in self._catalog().models):
            raise ModelsError(
                "La copie de ce modèle livrée avec Coulisses est introuvable : réinstallez "
                "Coulisses depuis le DMG."
            )
        return None

    def install_shipped(self) -> list[ModelAction]:
        """Each model shipped with the application (engine ADR 0081) that the chain lacks,
        installed from its copy there, without the network: at start, before anything says
        it is missing. Each is a task like any other, its failure said (`integrity`…).
        From the repository, with no copy: nothing, the model is downloaded as before."""
        shipped = {m.key for m in self._catalog().models if m.bundled}
        lacking = sorted({p.model for p in self.ready().missing if p.model is not None} & shipped)
        started: list[ModelAction] = []
        for key in lacking:
            if self._bundled(key) is None:
                continue  # from the repository: downloaded when asked
            with self._lock:
                running = self._tasks.get(("model", key))
                if running is not None and running.state == "running":
                    continue
            started.append(self.start("model", key))
        return started

    def _run(self, key: tuple[Kind, str], cancel: threading.Event, source: Path | None) -> None:
        """`source`: the copy shipped with the application to install from, else None."""
        kind, name = key

        def progress(step: DownloadProgress) -> None:
            with self._lock:
                task = self._tasks[key]
                task.done_bytes = step.done_bytes
                task.total_bytes = step.total_bytes

        try:
            if source is not None:
                # Shipped with the application: copied and checked, never downloaded.
                self._install_from_app(name, source, root=self._root)
            elif kind == "model":
                self._fetch(name, on_progress=progress, cancel=cancel, root=self._root)
            else:
                self._install(name, on_progress=progress, cancel=cancel)
        except ModelActionError as exc:
            log.warning("%s %s: %s %s", kind, name, exc.code, exc)
            details: dict[str, Any] = dict(getattr(exc, "details", {}) or {})
            self._finish(
                key,
                "cancelled" if exc.code == ModelActionCode.CANCELLED else "failed",
                error=(
                    "La copie de ce modèle livrée avec Coulisses est incomplète ou abîmée : "
                    "réinstallez Coulisses depuis le DMG."
                )
                if source is not None and exc.code == ModelActionCode.INTEGRITY
                else said(exc),
                code=exc.code.value,
                detail=str(exc),
                terms_url=details.get("url") if isinstance(details.get("url"), str) else None,
            )
            return
        # Anything else: said, never lost in a thread (P8).
        except Exception as exc:
            log.exception("%s %s", kind, name)
            self._finish(
                key,
                "failed",
                error="L'opération a échoué (le détail est dans le journal du service).",
                code="failed",
                detail=f"{type(exc).__name__}: {exc}",
            )
            return
        self._finish(key, "done")
        if self.after_install is not None:
            # Its own failure is not the download's: logged, the download stays done.
            try:
                self.after_install()
            except Exception:
                log.exception("after installing %s %s", kind, name)

    def _finish(self, key: tuple[Kind, str], state: str, **fields: Any) -> None:
        with self._lock:
            task = self._tasks[key]
            self._tasks[key] = task.model_copy(
                update={"state": state, "finished_at": datetime.now(UTC), **fields}
            )

    def cancel(self, kind: Kind, name: str) -> None:
        with self._lock:
            task = self._tasks.get((kind, name))
            if task is None or task.state != "running":
                raise ModelsError("Rien n'est en cours pour celui-ci.")
            if task.from_app:
                # The engine's install from the app takes no stop: refused, not ignored.
                raise ModelsError(
                    "L'installation depuis Coulisses ne s'arrête pas : elle prend quelques "
                    "secondes."
                )
            self._cancels[(kind, name)].set()

    def remove(self, name: str) -> None:
        """A model removed, and its interrupted download: asked and confirmed by the user."""
        with self._lock:
            task = self._tasks.get(("model", name))
            if task is not None and task.state == "running":
                raise ModelsError("Arrêtez d'abord son téléchargement.")
        try:
            self._discard(name, root=self._root)
        except ModelActionError as exc:
            log.warning("removing %s: %s %s", name, exc.code, exc)
            raise ModelsError(said(exc)) from exc
        except Exception as exc:
            # Beyond its coded errors (a folder it cannot delete…): said, not a 500 (P8).
            log.exception("removing %s failed", name)
            raise ModelsError(
                "Ce modèle n'a pas pu être supprimé (le détail est dans le journal du service)."
            ) from exc
        with self._lock:
            self._tasks.pop(("model", name), None)

    def replace(self, name: str) -> ModelAction:
        """A model damaged or of an old revision, removed and downloaded again at once: asked
        by the user. The engine downloads one only where there is none; the language it serves
        is no reason to keep it (ADR 0072), since it comes back."""
        found = next((m for m in self.inventory().models if m.key == name), None)
        if found is None or not (found.state == "altered" or found.outdated):
            raise ModelsError("Ce modèle n'est ni abîmé ni d'une ancienne version.")
        if not found.in_catalog:
            raise ModelsError("Ce modèle ne se télécharge plus : il ne peut pas être remplacé.")
        self._shipped_copy(name)  # refused before anything is removed
        self.remove(name)
        return self.start("model", name)

    def remove_environment(self, path: str) -> None:
        """An environment that only takes space (an older lock's, or an interrupted
        install), by the path the inventory gives: asked and confirmed by the user. The
        engine refuses the one the processing uses (`current_environment`)."""
        with self._lock:
            if any(a.kind == "environment" and a.state == "running" for a in self._tasks.values()):
                raise ModelsError("Attendez la fin de l'installation en cours.")
        try:
            self._discard_environment(path)
        except ModelActionError as exc:
            log.warning("removing the environment %s: %s %s", path, exc.code, exc)
            raise ModelsError(said(exc)) from exc
        except Exception as exc:
            log.exception("removing the environment %s failed", path)
            raise ModelsError(
                "Cet environnement n'a pas pu être supprimé (le détail est dans le journal du "
                "service)."
            ) from exc

    def forget(self, kind: Kind, name: str) -> None:
        """A finished task, put away (its message read)."""
        with self._lock:
            task = self._tasks.get((kind, name))
            if task is not None and task.state != "running":
                del self._tasks[(kind, name)]

    def shutdown(self) -> None:
        """The service stops: every download and install is stopped (their partial folders
        are kept, they resume next time)."""
        try:
            self._stop_all()
        finally:
            with self._lock:
                cancels = list(self._cancels.values())
                threads = list(self._threads)
            for cancel in cancels:
                cancel.set()
            for thread in threads:
                thread.join(timeout=10)

    def downloading(self) -> bool:
        """Something is being downloaded or installed (quitting would stop it)."""
        with self._lock:
            return any(a.state == "running" for a in self._tasks.values())

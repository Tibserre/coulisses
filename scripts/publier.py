"""Publish a version of Coulisses.app for the friends (ADR 0040, 0064; plan step 11f), from this
Mac.

    uv run python scripts/publier.py --numeroter          numbers it, on main (ADR 0064)
    uv run python scripts/publier.py vX.Y.Z [--premiere]  prepares, sends nothing
    uv run python scripts/publier.py vX.Y.Z --envoyer     that preparation, as a pre-release
    uv run python scripts/publier.py vX.Y.Z --confirmer   the friends get it

Numbering (--numeroter) gives the publication its version, the next one after the last
published (scripts/release.py --publier): version files, the « Non publié » section of
CHANGELOG.md becomes its own, commit and tag. That section is then rewritten for the users
and committed, before preparing. Merges into main set no version.
Preparing, each step stopping the next:
1. the tag exists and this repository is clean; the tag is checked out in a worktree of the
   cache: what is published is exactly the tag;
2. the quick checks of the tag (its environments, types, lint, the interface's tests);
3. side by side (their own ports and folders; they share the machine, so a step may run
   slower, never silently wrong): the Python tests (the slow ones on the real models
   included), and the build, signed with the certificate (`construire.py`), followed by
4. the designated requirement, the previous publication's (otherwise the friends would lose
   their permissions; without any confirmed publication here, only --premiere goes on),
5. then side by side the package test with --publication (an ad hoc signature, or no update
   key, fails) and the migration: the previous published app makes a base with a session,
   the new one opens it, network cut, with empty models.
   What runs side by side writes to its log in the worktree, shown on failure;
6. the DMG (the app inside signed, the image itself not); its EdDSA signature; the notes,
   from this repository's CHANGELOG.md, which must hold the tag (a section written from the
   commits is read again before publishing, and corrected after its tag if need be); the
   appcast, signed too (the app requires it), without any remote resource.
Everything is kept in ~/Coulisses/Publications/vX.Y.Z.

Sending (--envoyer) takes that preparation as it is (never built again), pushes the tag and
makes a GitHub pre-release with the DMG and the notes, without the appcast: the friends get
nothing yet; the user installs it and uses it. A preparation once sent is never replaced.
Confirming (--confirmer) checks that the repository is public and that GitHub holds the very
DMG prepared, then uploads the appcast and makes the release the latest: the friends' apps
find it. Cut short, it can be run again. One publication at a time on this Mac.
"""

from __future__ import annotations

import argparse
import fcntl
import hashlib
import html
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import tomllib
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from email.utils import format_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path.home() / "Library" / "Caches" / "Coulisses" / "construction"
PUBLICATIONS = Path.home() / "Coulisses" / "Publications"
CONFIRMED = "confirmee"
SENDING = "envoi-commence"
SENT = "envoyee"
TAG = re.compile(r"^v(\d+\.\d+\.\d+)$")
SPARKLE_NS = "http://www.andymatuschak.org/xml-namespaces/sparkle"


def say(text: str) -> None:
    print(text, flush=True)


def fail(text: str) -> None:
    print(f"ÉCHEC : {text}", file=sys.stderr, flush=True)
    raise SystemExit(1)


def run(command: list[str | Path], **options: object) -> subprocess.CompletedProcess[str]:
    done = subprocess.run(
        [str(c) for c in command], capture_output=True, text=True, check=False, **options
    )
    if done.returncode != 0:
        print(done.stdout[-4000:], done.stderr[-4000:], sep="\n", file=sys.stderr)
        fail(f"{Path(str(command[0])).name} {' '.join(str(c) for c in command[1:3])} a échoué")
    return done


def shown(command: list[str | Path], cwd: Path, log: Path | None = None) -> None:
    """A step whose output is long (tests, build): shown as it goes, or written to `log`
    when it runs beside another (its end shown on failure)."""
    say(f"   $ {' '.join(str(c) for c in command)}" + (f"  (journal : {log.name})" if log else ""))
    if log is None:
        code = subprocess.run([str(c) for c in command], cwd=cwd, check=False).returncode
    else:
        with log.open("a", encoding="utf-8") as out:
            code = subprocess.run(
                [str(c) for c in command], cwd=cwd, stdout=out, stderr=subprocess.STDOUT
            ).returncode
    if code != 0:
        if log is not None:
            print(log.read_text(encoding="utf-8", errors="replace")[-4000:], file=sys.stderr)
        where = f" (journal complet : {log})" if log is not None else ""
        fail(f"{' '.join(str(c) for c in command[:3])} a échoué{where}")


def side_by_side(*steps: Callable[[], object]) -> list[object]:
    """Steps that share nothing run at once; their results in order. A failure (SystemExit)
    is raised once every step has ended: a step already running is never cut short."""
    with ThreadPoolExecutor(len(steps)) as pool:
        futures = [pool.submit(step) for step in steps]
    return [future.result() for future in futures]


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def settings() -> dict:
    return tomllib.loads((ROOT / "scripts" / "construction.toml").read_text(encoding="utf-8"))


# -- what is published: pure, tested (tests/test_publication.py) ------------------------------


def version_of(tag: str) -> str:
    found = TAG.match(tag)
    if found is None:
        fail(f"« {tag} » n'est pas une étiquette de version (vX.Y.Z)")
    return found.group(1)


def release_notes(changelog: str, version: str) -> str:
    """The version's section of CHANGELOG.md, without its heading (Markdown)."""
    lines = changelog.splitlines()
    start = next((i for i, line in enumerate(lines) if line.startswith(f"## v{version} ")), None)
    if start is None:
        fail(f"v{version} n'est pas dans CHANGELOG.md")
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
    return "\n".join(lines[start + 1 : end]).strip() + "\n"


def notes_html(notes: str) -> str:
    """The notes as plain HTML for Sparkle's window: headings and lists, nothing remote."""
    out: list[str] = []
    in_list = False
    for line in notes.splitlines():
        if line.startswith("- "):
            if not in_list:
                out.append("<ul>")
                in_list = True
            out.append(f"<li>{html.escape(line[2:])}</li>")
            continue
        if in_list:
            out.append("</ul>")
            in_list = False
        if line.startswith("### "):
            out.append(f"<h3>{html.escape(line[4:])}</h3>")
        elif line.strip():
            out.append(f"<p>{html.escape(line)}</p>")
    if in_list:
        out.append("</ul>")
    return "\n".join(out)


# Sparkle (2.5+) marks the section of the installed version (CFBundleVersion, the version
# itself here); hiding it and every older one leaves the notes of each version skipped.
SKIPPED_ONLY = (
    "<style>div.sparkle-installed-version, div.sparkle-installed-version ~ div"
    " { display: none; }</style>"
)


def cumulative_notes_html(changelog: str, version: str) -> str:
    """The notes of this version and every one published before, newest first: Sparkle's
    window keeps those newer than the installed version, so nothing skipped goes unseen."""
    current = tuple(map(int, version.split(".")))
    found = re.findall(r"^## v(\d+)\.(\d+)\.(\d+) ", changelog, re.M)
    older = sorted(
        {tuple(map(int, v)) for v in found if tuple(map(int, v)) <= current}, reverse=True
    )
    if not older or older[0] != current:
        fail(f"v{version} n'est pas dans CHANGELOG.md")
    sections = []
    for numbers in older:
        each = ".".join(map(str, numbers))
        body = notes_html(release_notes(changelog, each))
        sections.append(
            f'<div data-sparkle-version="{each}">\n<h2>Coulisses {each}</h2>\n{body}\n</div>'
        )
    return SKIPPED_ONLY + "\n" + "\n".join(sections)


def dmg_url(repository: str, version: str) -> str:
    return f"https://github.com/{repository}/releases/download/v{version}/Coulisses-{version}.dmg"


def appcast(
    version: str,
    description_html: str,
    url: str,
    length: int,
    ed_signature: str,
    minimum_macos: str,
) -> str:
    """One item: the version published. Its notes (HTML) are inline (no releaseNotesLink), the DMG
    is on github.com only; the whole feed is then signed by sign_update."""
    if not url.startswith("https://github.com/"):
        fail(f"le DMG doit être sur github.com : {url}")
    published = format_datetime(datetime.now(UTC))
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        f'<rss version="2.0" xmlns:sparkle="{SPARKLE_NS}">\n'
        "  <channel>\n"
        "    <title>Coulisses</title>\n"
        "    <language>fr</language>\n"
        "    <item>\n"
        f"      <title>Coulisses {version}</title>\n"
        f"      <pubDate>{published}</pubDate>\n"
        f"      <sparkle:version>{version}</sparkle:version>\n"
        f"      <sparkle:shortVersionString>{version}</sparkle:shortVersionString>\n"
        f"      <sparkle:minimumSystemVersion>{minimum_macos}</sparkle:minimumSystemVersion>\n"
        f"      <description><![CDATA[{description_html}]]></description>\n"
        f'      <enclosure url="{html.escape(url)}" length="{length}"'
        f' type="application/octet-stream" sparkle:edSignature="{ed_signature}"/>\n'
        "    </item>\n"
        "  </channel>\n"
        "</rss>\n"
    )


def parse_signature(output: str) -> tuple[str, int]:
    """sign_update's `sparkle:edSignature="…" length="…"`."""
    found = re.search(r'sparkle:edSignature="([^"]+)"\s+length="(\d+)"', output)
    if found is None:
        fail(f"signature EdDSA illisible : {output.strip()[:200]}")
    return found.group(1), int(found.group(2))


# -- preparing ------------------------------------------------------------------------------


def checked_out(tag: str) -> Path:
    if run(["git", "-C", ROOT, "status", "--porcelain"]).stdout.strip():
        fail("le dépôt a des changements non commités : commitez ou rangez-les d'abord")
    if not run(["git", "-C", ROOT, "tag", "--list", tag]).stdout.strip():
        fail(f"l'étiquette {tag} n'existe pas (elle naît de publier.py --numeroter)")
    # The notes come from this checkout's CHANGELOG.md: it must hold the tag, so that its
    # section is the one written for it (and corrected since, if need be).
    merged = subprocess.run(["git", "-C", ROOT, "merge-base", "--is-ancestor", tag, "HEAD"])
    if merged.returncode != 0:
        fail(f"ce dépôt ne contient pas {tag} : lancez la publication depuis main à jour")
    work = CACHE / f"publication-{tag}"
    if work.exists():
        say(f"   l'essai précédent de {tag} ({work}) est retiré")
        run(["git", "-C", ROOT, "worktree", "remove", "--force", work])
    run(["git", "-C", ROOT, "worktree", "add", "--detach", work, tag])
    return work


def one_at_a_time() -> object:
    """Two publications at once would remove each other's worktree."""
    CACHE.mkdir(parents=True, exist_ok=True)
    handle = (CACHE / "publication.verrou").open("a+", encoding="utf-8")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        fail("une autre publication tourne déjà sur ce Mac")
    return handle


def quick_checks(work: Path) -> None:
    """Before anything runs side by side: what installs (the build reuses both
    environments, never installing beside the tests) and what is quick."""
    say("2. Les vérifications rapides de l'étiquette…")
    shown(["uv", "sync", "--offline", "--all-extras"], work)
    shown(["uv", "run", "--offline", "ruff", "check", "."], work)
    shown(["uv", "run", "--offline", "pyright"], work)
    web = work / "web"
    shown(["npm", "ci", "--offline", "--no-audit", "--no-fund", "--ignore-scripts"], web)
    for script in ("typecheck", "test", "lint"):
        shown(["npm", "run", "-s", script], web)


def python_tests(work: Path) -> None:
    log = work / "tests.log"
    shown(["uv", "run", "--offline", "pytest", "-q"], work, log)
    # And those on the real models of the retained chain (~/Coulisses/Modèles), set aside
    # from the everyday run: a version is published only if they all ran and passed (one
    # skipped, for want of `say` or ffmpeg, stops it too).
    slow = ["uv", "run", "--offline", "pytest", "-q", "-m", "slow", "-rs"]
    say(f"   $ {' '.join(slow)}")
    done = run(slow, cwd=work)
    summary = done.stdout.strip().splitlines()[-1] if done.stdout.strip() else ""
    if "skipped" in summary or "passed" not in summary:
        print(done.stdout[-2000:], file=sys.stderr)
        fail(f"tests lents : tous doivent tourner et passer ({summary or 'aucun résultat'})")
    say(f"   tests lents : {summary}")


def built_as(identifier: str, tag: str) -> None:
    """The app built says it is exactly the tag (ADR 0064), not code around it."""
    if identifier.strip() != tag:
        fail(f"l'app construite se dit « {identifier.strip()} », pas {tag}")


def build_and_test(work: Path, tag: str, previous: Path | None) -> tuple[Path, str]:
    """Steps 3 (the build), 4 and 5: the app and its designated requirement."""
    shown(
        ["uv", "run", "--offline", "python", "scripts/construire.py"],
        work,
        work / "construction.log",
    )
    app = work / "dist" / "Coulisses.app"
    built_as((app / "Contents" / "Resources" / "identifiant-de-version").read_text("utf-8"), tag)

    say("4. La même exigence désignée que la version publiée avant…")
    requirement = designated_requirement(app)
    if previous is None:
        say("   première publication (--premiere) : rien à comparer")
    else:
        before = (previous / "exigence.txt").read_text(encoding="utf-8").strip()
        if before != requirement:
            fail(
                f"exigence désignée changée depuis {previous.name} : "
                "les amis perdraient leurs permissions"
            )
        say(f"   la même que {previous.name}")

    say("5. Essai du paquet, à côté de la migration depuis la version publiée avant…")
    side_by_side(
        lambda: shown(
            ["scripts/essai-paquet.sh", "--publication", app], work, work / "essai-paquet.log"
        ),
        lambda: (
            migration_test(previous, app)
            if previous is not None
            else say("   première publication (--premiere) : rien à migrer")
        ),
    )
    return app, requirement


def designated_requirement(app: Path) -> str:
    shown_req = run(["codesign", "--display", "--requirements", "-", app]).stdout.strip()
    line = shown_req.splitlines()[-1] if shown_req else ""
    if not line.startswith("designated =>") or "certificate leaf" not in line:
        fail(f"exigence désignée inattendue : « {line} »")
    return line


def numbers(version: str) -> tuple[int, ...]:
    return tuple(int(n) for n in version.split("."))


def previous_publication(version: str) -> Path | None:
    """The latest confirmed publication older than this one, if any."""
    if not PUBLICATIONS.is_dir():
        return None
    older = [
        p
        for p in PUBLICATIONS.iterdir()
        if (p / CONFIRMED).is_file()
        and TAG.match(p.name)
        and numbers(p.name[1:]) < numbers(version)
    ]
    return max(older, key=lambda p: numbers(p.name[1:])) if older else None


NETWORK_CUT = """(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(allow network-outbound (remote unix-socket))
"""


def service(app: Path, work: Path, port: int) -> subprocess.Popen[bytes]:
    """The app's service as its launcher starts it (see essai-paquet.sh), network cut, on
    `work/donnees`, with empty models and environments: a session imported there fails
    at once instead of being processed."""
    resources = app / "Contents" / "Resources"
    for folder in ("modeles", "environnements"):
        (work / folder).mkdir(exist_ok=True)
    (work / "reseau.sb").write_text(NETWORK_CUT, encoding="utf-8")
    env = {
        "HOME": str(Path.home()),
        "TMPDIR": os.environ.get("TMPDIR", "/tmp"),
        "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
        "COULISSES_RESSOURCES": str(resources),
        "COULISSES_DATA_DIR": str(work / "donnees"),
        "COULISSES_MODELS_DIR": str(work / "modeles"),
        "COULISSES_ENVS_DIR": str(work / "environnements"),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONNOUSERSITE": "1",
    }
    command = ["sandbox-exec", "-f", work / "reseau.sb"]
    command += [resources / "python" / "bin" / "python3", "-I", "-B", "-u", "-m"]
    command += ["coulisses_app.cli", "--sans-navigateur", "--port", str(port)]
    with (work / "service.log").open("ab") as out:
        return subprocess.Popen(
            [str(c) for c in command], env=env, stdout=out, stderr=out, cwd=Path.home()
        )


def answering(port: int, within: float = 120) -> str:
    deadline = time.monotonic() + within
    while time.monotonic() < deadline:
        done = subprocess.run(
            ["curl", "-s", "-m", "1", f"http://127.0.0.1:{port}/api/etat"],
            capture_output=True,
            text=True,
            check=False,
        )
        if done.returncode == 0 and done.stdout:
            return done.stdout
        time.sleep(1)
    fail(f"le service ne répond pas sur le port {port}")
    return ""


def stop(process: subprocess.Popen[bytes]) -> None:
    process.send_signal(signal.SIGINT)
    try:
        process.wait(timeout=60)
    except subprocess.TimeoutExpired:
        process.kill()
        fail("le service ne s'est pas arrêté")


def migration_test(previous: Path, app: Path) -> None:
    """The previous published app makes a base with a session; the new one opens it."""
    dmgs = sorted(previous.glob("Coulisses-*.dmg"))
    if not dmgs:
        fail(f"pas de DMG dans {previous}")
    with tempfile.TemporaryDirectory(prefix="coulisses-migration-") as work_dir:
        work = Path(work_dir)
        # A copy: the package test, running beside, follows every process of `app` by its
        # path (essai-paquet.sh, the network proof); this service must not be among them.
        run(["ditto", app, work / "Coulisses.app"])
        app = work / "Coulisses.app"
        mount = work / "ancienne"
        run(["hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", mount, dmgs[0]])
        try:
            run(["say", "-v", "Thomas", "-o", work / "voix.aiff", "Bonjour à tous."])
            old = service(mount / "Coulisses.app", work, 8797)
            try:
                answering(8797)
                made = run(
                    [
                        *("curl", "-s", "-f", "-F", f"fichier=@{work / 'voix.aiff'}"),
                        *("-F", "non_nommes=1", "http://127.0.0.1:8797/api/seances"),
                    ]
                ).stdout
            finally:
                stop(old)
        finally:
            run(["hdiutil", "detach", mount])
        session_id = json.loads(made)["id"]
        new = service(app, work, 8797)
        try:
            answering(8797)
            found = subprocess.run(
                ["curl", "-s", "-f", f"http://127.0.0.1:8797/api/seances/{session_id}"],
                capture_output=True,
                check=False,
            ).returncode
        finally:
            stop(new)
        if found != 0:
            print((work / "service.log").read_text(errors="replace")[-3000:], file=sys.stderr)
            fail("la séance de l'ancienne version ne se retrouve pas dans la nouvelle")
    say(f"   une séance faite par {previous.name} s'ouvre dans la nouvelle version")


def make_dmg(app: Path, target: Path) -> None:
    """The DMG, not signed itself: macOS checks a signed disk image when it opens it, and one
    signed with a certificate it does not know is blocked, a second time after the app. The
    app inside is signed with the certificate, and the DMG with the update key (EdDSA)."""
    with tempfile.TemporaryDirectory(prefix="coulisses-dmg-") as work_dir:
        staging = Path(work_dir) / "Coulisses"
        staging.mkdir()
        run(["ditto", app, staging / "Coulisses.app"])
        (staging / "Applications").symlink_to("/Applications")
        run(
            [
                *("hdiutil", "create", "-volname", "Coulisses", "-srcfolder", staging),
                *("-fs", "APFS", "-format", "ULFO", "-ov", target),
            ]
        )


def replaceable(out: Path) -> bool:
    """Whether an earlier preparation of the same tag may be replaced: never once sent
    (its DMG is on GitHub and cannot be built again identically), nor once confirmed."""
    if (out / CONFIRMED).is_file():
        fail(f"{out.name} est déjà publiée pour les amis : une version se corrige par une suivante")
    if (out / SENT).is_file() or (out / SENDING).is_file():
        fail(
            f"{out.name} est déjà envoyée (ou son envoi a commencé) : reprenez avec --envoyer "
            "puis --confirmer, ou publiez une version suivante"
        )
    return out.exists()


def same_repository(origin: str, repository: str) -> bool:
    """Whether the remote `origin` is exactly github.com/<repository> (https or ssh)."""
    path = re.sub(r"^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)", "", origin)
    return path.removesuffix(".git").removesuffix("/") == repository


def prepare(tag: str, first: bool) -> Path:
    version = version_of(tag)
    pinned = settings()
    out = PUBLICATIONS / tag
    replaced = replaceable(out)
    previous = previous_publication(version)
    if previous is None and not first:
        fail(
            f"aucune version confirmée avant {tag} dans {PUBLICATIONS} : sans elle, ni "
            "l'exigence désignée ni la migration ne se vérifient. Pour la toute première "
            "publication, relancez avec --premiere."
        )
    if previous is not None and first:
        fail(f"--premiere, alors que {previous.name} est déjà publiée")
    tools = CACHE / f"sparkle-{pinned['sparkle']['version']}" / "extrait" / "bin"
    if not (tools / "sign_update").is_file():
        fail(f"{tools / 'sign_update'} manque : lancez d'abord scripts/construire.py --telecharger")
    say(f"1. L'étiquette {tag}, telle quelle…")
    work = checked_out(tag)
    say(f"   (en cas d'échec, l'étiquette reste dans {work} pour comprendre)")
    quick_checks(work)
    say("3. Les tests Python, à côté de la construction signée…")
    _, (app, requirement) = side_by_side(
        lambda: python_tests(work), lambda: build_and_test(work, tag, previous)
    )

    say("6. DMG, signatures, notes et appcast…")
    if replaced:
        say(f"   la préparation précédente de {tag}, jamais envoyée, est remplacée")
        shutil.rmtree(out)
    out.mkdir(parents=True)
    dmg = out / f"Coulisses-{version}.dmg"
    make_dmg(app, dmg)
    signature, length = parse_signature(run([tools / "sign_update", dmg]).stdout)
    # The notes from this repository's CHANGELOG.md, not the tag's: a section written by
    # release.py from the commits can be corrected after the tag, which never moves.
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    (out / "notes.md").write_text(release_notes(changelog, version), encoding="utf-8")
    feed = out / "appcast.xml"
    feed.write_text(
        appcast(
            version,
            cumulative_notes_html(changelog, version),
            dmg_url(pinned["publication"]["repository"], version),
            length,
            signature,
            pinned["app"]["minimum_macos"],
        ),
        encoding="utf-8",
    )
    run([tools / "sign_update", feed])  # the signature goes inside it (SURequireSignedFeed)
    run([tools / "sign_update", "--verify", feed])
    run([tools / "sign_update", "--verify", dmg, signature])
    (out / "exigence.txt").write_text(requirement + "\n", encoding="utf-8")
    (out / "empreinte.txt").write_text(sha256(dmg) + "\n", encoding="utf-8")
    run(["git", "-C", ROOT, "worktree", "remove", "--force", work])
    size = run(["du", "-sh", dmg]).stdout.split()[0]
    say(
        f"Prêt : {dmg} ({size}), notes et appcast dans {out}. Rien n'est encore envoyé.\n"
        f"Pour l'envoyer en pré-version : uv run python scripts/publier.py {tag} --envoyer"
    )
    return out


# -- sending and confirming ----------------------------------------------------------------


def send(tag: str) -> None:
    """The preparation as it is (never built again), as a GitHub pre-release."""
    repository = settings()["publication"]["repository"]
    version = version_of(tag)
    out = PUBLICATIONS / tag
    dmg = out / f"Coulisses-{version}.dmg"
    if not (out / "appcast.xml").is_file() or not dmg.is_file():
        fail(f"{tag} n'est pas préparée ici : lancez d'abord scripts/publier.py {tag}")
    if (out / CONFIRMED).is_file() or (out / SENT).is_file():
        fail(f"{tag} est déjà envoyée : il reste --confirmer")
    expected = (out / "empreinte.txt").read_text(encoding="utf-8").strip()
    if sha256(dmg) != expected:
        fail(f"{dmg} a changé depuis sa préparation")
    origin = run(["git", "-C", ROOT, "remote", "get-url", "origin"]).stdout.strip()
    if not same_repository(origin, repository):
        fail(f"origin ({origin}) n'est pas {repository}")
    # Before anything leaves: from now on, this preparation is never replaced.
    (out / SENDING).write_text(datetime.now(UTC).isoformat() + "\n", encoding="utf-8")
    say(f"Envoi de la pré-version {tag} sur GitHub ({repository}), sans appcast…")
    run(["git", "-C", ROOT, "push", "origin", tag])
    existing = subprocess.run(
        ["gh", "release", "view", tag, "--repo", repository, "--json", "isPrerelease,assets"],
        capture_output=True,
        text=True,
        check=False,
    )
    if existing.returncode == 0:  # an earlier send cut short after creating the release
        fields = json.loads(existing.stdout)
        if not any(a.get("name") == dmg.name for a in fields.get("assets", [])):
            fail(
                f"la pré-version {tag} existe sur GitHub sans son DMG (envoi coupé) : "
                f"supprimez-la (gh release delete {tag} --repo {repository}), "
                "puis relancez --envoyer"
            )
        release_state(fields, dmg.name, expected)
        say("   la pré-version existait déjà, avec ce DMG : l'envoi est repris")
    else:
        run(
            [
                *("gh", "release", "create", tag, "--repo", repository, "--prerelease"),
                *("--verify-tag", "--title", f"Coulisses {version}"),
                *("--notes-file", out / "notes.md", dmg),
            ]
        )
    (out / SENT).write_text(datetime.now(UTC).isoformat() + "\n", encoding="utf-8")
    say(
        f"Pré-version {tag} envoyée. Installez-la depuis GitHub, servez-vous-en, puis :\n"
        f"   uv run python scripts/publier.py {tag} --confirmer"
    )


def release_state(fields: dict, dmg_name: str, expected_sha256: str) -> str:
    """What GitHub holds for the tag (`gh release view --json isPrerelease,assets`):
    "pre-release" or "published", with the very DMG prepared; anything else stops."""
    digests = [a.get("digest") for a in fields.get("assets", []) if a.get("name") == dmg_name]
    if digests != [f"sha256:{expected_sha256}"]:
        fail(f"le DMG sur GitHub n'est pas celui préparé ({digests or 'absent'})")
    return "pre-release" if fields.get("isPrerelease") else "published"


def confirm(tag: str) -> None:
    pinned = settings()
    repository = pinned["publication"]["repository"]
    version = version_of(tag)
    out = PUBLICATIONS / tag
    if not (out / SENT).is_file():
        fail(f"{tag} n'a pas été envoyée depuis ce Mac ({out})")
    visibility = run(
        ["gh", "repo", "view", repository, "--json", "visibility", "-q", ".visibility"]
    )
    if visibility.stdout.strip() != "PUBLIC":
        fail(f"{repository} est privé : les apps des amis ne pourraient pas lire l'appcast")
    fields = json.loads(
        run(
            [
                *("gh", "release", "view", tag, "--repo", repository),
                *("--json", "isPrerelease,assets"),
            ]
        ).stdout
    )
    expected = (out / "empreinte.txt").read_text(encoding="utf-8").strip()
    state = release_state(fields, f"Coulisses-{version}.dmg", expected)
    tools = CACHE / f"sparkle-{pinned['sparkle']['version']}" / "extrait" / "bin"
    run([tools / "sign_update", "--verify", out / "appcast.xml"])  # unchanged since signed
    say(f"Publication de {tag} pour les amis…")
    # Again after a confirmation cut short: the appcast is the one prepared, replaced.
    run(["gh", "release", "upload", tag, out / "appcast.xml", "--repo", repository, "--clobber"])
    if state == "pre-release":
        run(["gh", "release", "edit", tag, "--repo", repository, "--prerelease=false", "--latest"])
    feed = run(["curl", "-sSfL", "-m", "30", pinned["sparkle"]["feed_url"]]).stdout
    if f"<sparkle:version>{version}</sparkle:version>" not in feed:
        fail("l'appcast publié ne donne pas cette version")
    (out / CONFIRMED).write_text(datetime.now(UTC).isoformat() + "\n", encoding="utf-8")
    say(f"{tag} est publiée : les apps des amis la trouveront à leur prochaine recherche.")


def number() -> None:
    """The version of the next publication (scripts/release.py --publier), from main."""
    done = subprocess.run(
        [sys.executable, ROOT / "scripts" / "release.py", "--publier"], check=False
    )
    if done.returncode != 0:
        raise SystemExit(done.returncode)
    tag = run(["git", "-C", ROOT, "describe", "--tags", "--exact-match"]).stdout.strip()
    say(
        f"Ensuite : réécrire pour les utilisateurs la section {tag} de CHANGELOG.md, la "
        f"commiter, puis : uv run python scripts/publier.py {tag}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Publie Coulisses.app (ADR 0040, 0064).")
    parser.add_argument("etiquette", nargs="?", help="vX.Y.Z")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--envoyer", action="store_true", help="envoyer la pré-version préparée")
    action.add_argument("--confirmer", action="store_true", help="la publier pour les amis")
    action.add_argument("--numeroter", action="store_true", help="numéroter la publication")
    parser.add_argument("--premiere", action="store_true", help="la toute première publication")
    args = parser.parse_args()
    if args.numeroter:
        if args.etiquette or args.premiere:
            parser.error("--numeroter se lance seul : il donne l'étiquette")
        number()
        return
    if not args.etiquette:
        parser.error("l'étiquette vX.Y.Z est demandée (ou --numeroter)")
    if args.premiere and (args.envoyer or args.confirmer):
        parser.error("--premiere ne vaut que pour préparer")
    lock = one_at_a_time()
    try:
        if args.confirmer:
            confirm(args.etiquette)
        elif args.envoyer:
            send(args.etiquette)
        else:
            prepare(args.etiquette, args.premiere)
    finally:
        lock.close()  # type: ignore[attr-defined]


if __name__ == "__main__":
    main()

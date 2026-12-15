/** The library's logic (spec §7.11, ADR 0030), kept apart from the components to be
 *  tested: the routes, the tree of the side column, the name and state of a session. */
import type { Project, Session, Space } from "./api.ts";
import { formatDay } from "./retention.ts";

export type Route =
  | { page: "home" }
  | { page: "session"; id: string; at: number | null; tab: "summary" | null }
  | { page: "space"; id: number; part: SpacePart | null }
  | { page: "actions"; ref: string | null }
  | { page: "recording" }
  | { page: "settings"; part: string | null };

/** A space's detail pages, opened from its tiles (`#/espaces/3/glossaire`). */
export type SpacePart = "personnes" | "glossaire" | "projets";

/** `#/seance/<id>?t=12.5` opens a session at a measured time (a search hit). */
export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.split("?");
  const params = new URLSearchParams(query);
  const session = /^#\/seance\/([^/?#]+)/.exec(path);
  if (session) {
    const t = Number(params.get("t"));
    return {
      page: "session",
      id: decodeURIComponent(session[1]),
      at: params.has("t") && Number.isFinite(t) ? t : null,
      tab: params.get("onglet") === "resume" ? "summary" : null,
    };
  }
  const space = /^#\/espaces\/(\d+)(?:\/(personnes|glossaire|projets))?/.exec(path);
  if (space) return { page: "space", id: Number(space[1]), part: (space[2] as SpacePart | undefined) ?? null };
  if (path.startsWith("#/enregistrement")) return { page: "recording" };
  if (path.startsWith("#/reglages")) return { page: "settings", part: params.get("onglet") };
  const actions = /^#\/actions(?:\/([^/?#]+))?/.exec(path);
  if (actions) return { page: "actions", ref: actions[1] ? decodeURIComponent(actions[1]) : null };
  return { page: "home" };
}

export function sessionHref(id: string, at?: number | null, tab?: "summary"): string {
  const query = at != null ? `?t=${Math.round(at * 10) / 10}` : tab === "summary" ? "?onglet=resume" : "";
  return `#/seance/${encodeURIComponent(id)}${query}`;
}

const HOUR = new Intl.DateTimeFormat("fr-FR", { hour: "numeric", minute: "2-digit" });

/** How a session is named: its title, else its day and hour (two sessions the same day
 *  are told apart). */
export function sessionName(s: Pick<Session, "title" | "recorded_at">, now: Date = new Date()): string {
  if (s.title) return s.title;
  const [h, m] = HOUR.format(new Date(s.recorded_at)).split(":");
  return `Séance du ${formatDay(s.recorded_at, now)}, ${Number(h)} h ${m}`;
}

const SHORT_DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

/** A day as the side column says it: « 30 sept. ». */
export function shortDay(iso: string): string {
  return SHORT_DAY.format(new Date(iso));
}

/** What a group of the side column shows at first: the `limit` latest, and any other one
 *  that must stay in sight (the one open). */
export function visibleSessions<T>(list: T[], limit: number, pinned: (s: T) => boolean): T[] {
  return list.filter((s, i) => i < limit || pinned(s));
}

export type UnderWayKind = "recording" | "processing" | "waiting" | "failed";

/** What goes on with a session, or null. */
export function underWay(
  s: Pick<Session, "id" | "job_state"> & { processing_stopped?: boolean },
  recording: string | null,
): UnderWayKind | null {
  if (recording === s.id) return "recording";
  if (s.job_state === "running") return "processing";
  if (s.job_state === "queued") return "waiting";
  // Stopped by the user (ADR 0070): not an error.
  if (s.job_state === "failed" && !s.processing_stopped) return "failed";
  return null;
}

const UNDER_WAY_ORDER: UnderWayKind[] = ["recording", "processing", "waiting", "failed"];

/** « En cours », at the head of the column: what records first, then what is processed, what
 *  waits, what failed; the most recent first in each. */
export function sessionsUnderWay(
  sessions: Session[],
  recording: string | null,
): { session: Session; kind: UnderWayKind }[] {
  const rows = [...sessions].sort(byDate).flatMap((session) => {
    const kind = underWay(session, recording);
    return kind ? [{ session, kind }] : [];
  });
  return UNDER_WAY_ORDER.flatMap((kind) => rows.filter((r) => r.kind === kind));
}

/** A file being imported: its name, how much is sent, and the space it goes to. */
export interface Sending {
  name: string;
  fraction: number;
  spaceId: number | null;
}

export interface ProjectNode {
  project: Project;
  sessions: Session[];
}

export interface SpaceNode {
  space: Space;
  projects: ProjectNode[];
  /** Sessions in no project. */
  loose: Session[];
  archived: ProjectNode[];
}

const byDate = (a: Session, b: Session) => b.recorded_at.localeCompare(a.recorded_at) || b.id.localeCompare(a.id);
const byName = (a: ProjectNode, b: ProjectNode) =>
  a.project.name.localeCompare(b.project.name, "fr", { sensitivity: "base" });

/** The side column: each space (archived ones too, the column shows them apart), its
 *  projects (by name), then its sessions in no project; the most recent session first
 *  everywhere. */
export function buildTree(spaces: Space[], projects: Project[], sessions: Session[]): SpaceNode[] {
  return spaces.map((space) => {
      const own = sessions.filter((s) => s.space_id === space.id).sort(byDate);
      const nodes = projects
        .filter((p) => p.space_id === space.id)
        .map((project) => ({ project, sessions: own.filter((s) => s.project_id === project.id) }));
      const known = new Set(nodes.map((n) => n.project.id));
      return {
        space,
        projects: nodes.filter((n) => !n.project.archived).sort(byName),
        loose: own.filter((s) => s.project_id == null || !known.has(s.project_id)),
        archived: nodes.filter((n) => n.project.archived).sort(byName),
      };
    });
}

const CHANGED = "coulisses:bibliotheque";

/** Something the side column shows changed (a title, a project, a deletion): it reads the
 *  library again at once rather than at its next poll. */
export function libraryChanged(): void {
  window.dispatchEvent(new Event(CHANGED));
}

export function onLibraryChanged(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}

/** The space chosen last on the home page (this browser only). */
const SPACE_KEY = "coulisses.accueil.espace";

export function rememberedSpace(): number | null {
  try {
    const id = Number(localStorage.getItem(SPACE_KEY));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function rememberSpace(id: number): void {
  try {
    localStorage.setItem(SPACE_KEY, String(id));
  } catch {
    // Not remembered: the space of the latest session is offered next time.
  }
}

/** The space the side column shows (ADR 0106), this browser only. */
const COLUMN_KEY = "coulisses.colonne.espace";

export function rememberedColumn(): number | null {
  try {
    const id = Number(localStorage.getItem(COLUMN_KEY));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function rememberColumn(id: number): void {
  try {
    localStorage.setItem(COLUMN_KEY, String(id));
  } catch {
    // Not remembered: the column shows the latest session's space next time.
  }
}

/** The column follows what is open (a session, a space's page, even archived); else the
 *  space it showed last, if it still exists; else where a recording would start. */
export function columnSpace(
  spaces: Pick<Space, "id" | "archived">[],
  latestFirst: Pick<Session, "space_id">[],
  followed: number | null,
  remembered: number | null,
): number | null {
  return (
    spaces.find((s) => s.id === followed)?.id ??
    spaces.find((s) => s.id === remembered)?.id ??
    startSpace(spaces, latestFirst, null)
  );
}

/** Where « Nouvelle note » records off a session (ADR 0106): the space the column shows,
 *  if open; else the space chosen last, the latest session's, or the first open one. */
export function noteSpace(
  spaces: Pick<Space, "id" | "archived">[],
  latestFirst: Pick<Session, "space_id">[],
  shown: number | null,
  chosen: number | null,
): number | null {
  return spaces.some((s) => s.id === shown && !s.archived)
    ? shown
    : startSpace(spaces, latestFirst, chosen);
}

/** Where a session started from the home page (its button, or ⌘N) goes: the space chosen
 *  there, if still open; else the latest session's; else the first open one. */
export function startSpace(
  spaces: Pick<Space, "id" | "archived">[],
  latestFirst: Pick<Session, "space_id">[],
  chosen: number | null,
): number | null {
  const open = spaces.filter((s) => !s.archived);
  return (
    open.find((s) => s.id === chosen)?.id ??
    open.find((s) => s.id === latestFirst[0]?.space_id)?.id ??
    open[0]?.id ??
    null
  );
}

/** What the import takes (ADR 0069): audio, or video whose sound alone is processed. */
export const IMPORT_EXTENSIONS = [
  "wav", "m4a", "mp3", "flac", "ogg", "opus", "aac", "aif", "aiff", "caf", "mp4", "mov", "mkv", "webm",
];
export const IMPORT_ACCEPT = `audio/*,video/*,${IMPORT_EXTENSIONS.map((e) => `.${e}`).join(",")}`;

/** The file dropped (or chosen) to import, or why it is refused: one at a time, audio or
 *  video only. Nothing is sent for a refusal, and it is said. */
export function droppedFile<F extends { name: string; type: string }>(
  files: F[],
): { file: F } | { refusal: string } {
  if (files.length === 0) return { refusal: "Aucun fichier déposé." };
  if (files.length > 1)
    return { refusal: `${files.length} fichiers déposés : un seul à la fois, déposez-les un par un.` };
  const file = files[0];
  const extension = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  const media = file.type.startsWith("audio/") || file.type.startsWith("video/");
  if (!media && !IMPORT_EXTENSIONS.includes(extension))
    return { refusal: `« ${file.name} » n'est ni un fichier audio ni une vidéo.` };
  return { file };
}

/** Where an import goes: the place asked, if its space is open; else where the home page
 *  would record, with no project. */
export function importPlace(
  where: { spaceId: number | null; projectId: number | null },
  spaces: Pick<Space, "id" | "archived">[],
  latestFirst: Pick<Session, "space_id">[],
  chosen: number | null,
): { spaceId: number | null; projectId: number | null } {
  if (spaces.some((s) => s.id === where.spaceId && !s.archived)) return where;
  return { spaceId: startSpace(spaces, latestFirst, chosen), projectId: null };
}

/** The sessions, the most recently recorded first. */
export function latestFirst<S extends Pick<Session, "recorded_at">>(sessions: S[]): S[] {
  return [...sessions].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
}

/** « Options du connecteur » (ADR 0065): one answer of three for its two settings. */
export type ConnectorChoice = "closed" | "anonymous" | "named";

export function connectorChoice(s: Pick<Space, "connector_access" | "connector_names">): ConnectorChoice {
  return !s.connector_access ? "closed" : s.connector_names ? "named" : "anonymous";
}

/** Closing leaves the names setting as it was: opened again, it comes back. */
export function connectorChanges(
  choice: ConnectorChoice,
): Partial<Pick<Space, "connector_access" | "connector_names">> {
  return choice === "closed"
    ? { connector_access: false }
    : { connector_access: true, connector_names: choice === "named" };
}

/** A name matches what is typed without minding case or accents (« lea » finds Léa). */
export function nameMatches(name: string, typed: string): boolean {
  const bare = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  return bare(name).includes(bare(typed));
}

/** Where sessions about to move come from: per project they leave (null: « Sans projet »),
 *  the ones to put back there. Those already in place are left out. */
export function moveBack(
  sessions: readonly Session[],
  ids: readonly string[],
  to: number | null,
): [number | null, string[]][] {
  const from = new Map<number | null, string[]>();
  for (const s of sessions)
    if (ids.includes(s.id) && s.project_id !== to)
      from.set(s.project_id, [...(from.get(s.project_id) ?? []), s.id]);
  return [...from];
}

/** « 2 séances rangées dans « Tournée » ». */
export function movedText(count: number, project: string | null): string {
  return `${count === 1 ? "Séance rangée" : `${count} séances rangées`} dans «\u00a0${project ?? "Sans projet"}\u00a0»`;
}

/** The sessions whose voices could not be read to recognise people, said; null when none. */
export function unreadVoices(problems: string[]): string | null {
  if (!problems.length) return null;
  return `Coulisses n'a pas pu lire les voix de ${[...new Set(problems)].join(", ")} pour les reconnaître. Un fichier a-t-il été modifié ou supprimé dans le Finder ?`;
}

import type { CatalogModel, EnvironmentInfo, Inventory, Language, ModelAction, ModelsView, Readiness, UvStore } from "./api.ts";
import { languageWord } from "./languages.ts";

/** What each stage is for, said to the user. */
const STAGE_WORDS: Partial<Record<CatalogModel["stage"], string>> = {
  transcribe: "Transcription",
  align: "Alignement des mots",
  diarize: "Qui parle quand",
};

/** Sizes as the catalog gives them: in decimal gigabytes (4,7 Go). */
export function gigabytes(bytes: number): string {
  if (bytes < 1e9) return `${Math.max(1, Math.round(bytes / 1e6))} Mo`;
  return `${(bytes / 1e9).toFixed(1).replace(".", ",")} Go`;
}

export type ModelState =
  | { kind: "running"; action: ModelAction }
  /** `replacement`: no longer needed, another model does its job (engine v1.10.0); the
   *  engine's note says why, in French. */
  | { kind: "installed"; size: number; outdated: boolean; replacement: { by: string; note: string | null } | null }
  /** Damaged, or a folder Coulisses did not install: to remove, then download again. */
  | { kind: "altered"; size: number; problem: string | null }
  | { kind: "partial"; done: number }
  | { kind: "missing" };

export interface ModelRow {
  key: string;
  /** Null for what is on the disk but not in the catalog (an older engine's, a stray folder). */
  model: CatalogModel | null;
  /** What it is for, in French. */
  purpose: string;
  /** Needed by the chain that processes the sessions. */
  required: boolean;
  /** For the sessions of another language only (its code): the section « Langues » says
   *  it, outside developer mode (ADR 0072). */
  otherLanguage: string | null;
  state: ModelState;
  /** The last download, finished or stopped, with what it said. */
  last: ModelAction | null;
}

/** What a model of the catalog is for, said to the user. */
export function purposeOf(model: CatalogModel): string {
  return STAGE_WORDS[model.stage] ?? model.role;
}

/** For the sessions of another language than the one checked (French by default). */
function otherLanguage(model: CatalogModel, readiness: Readiness): boolean {
  return model.language != null && model.language !== readiness.language;
}

/** Its purpose, with its language when it is for another one: never two lines of the same
 *  name for two different models. */
function forLanguage(model: CatalogModel, readiness: Readiness, languages: Language[]): string {
  const purpose = purposeOf(model);
  if (!otherLanguage(model, readiness)) return purpose;
  // Named as the engine names it (GET /api/langues), never by the application (P6).
  const label = languages.find((l) => l.language === model.language)?.label;
  return label ? `${purpose} (${languageWord(label)})` : `${purpose} (autre langue)`;
}

/** A download over within the last few seconds: the disk may not have been read since. */
export function justEnded(action: ModelAction, now = Date.now()): boolean {
  if (!action.finished_at) return false;
  return now - Date.parse(action.finished_at) < 15_000;
}

/** Whether a row gives way to the tiles shown above it (ADR 0079): only what they say
 *  already, missing or downloading; anything else (interrupted, damaged, failed) keeps its
 *  row and its words (P8). */
export function shownByTiles(row: ModelRow, inPanel: Set<string>): boolean {
  if (!inPanel.has(row.key)) return false;
  if (row.state.kind !== "missing" && row.state.kind !== "running") return false;
  return row.last === null || row.last.state === "done";
}

function stateOf(
  key: string,
  inventory: Inventory,
  action: ModelAction | null,
  model: CatalogModel | null,
): ModelState {
  const there = inventory.models.find((m) => m.key === key);
  const partial = inventory.partial_downloads.find((p) => p.key === key);
  if (action?.state === "running") return { kind: "running", action };
  if (there && there.state !== "intact") return { kind: "altered", size: there.size_bytes, problem: there.problem };
  if (there)
    return {
      kind: "installed",
      size: there.size_bytes,
      outdated: there.outdated,
      replacement: there.replaced_by ? { by: there.replaced_by, note: model?.replacement_note ?? null } : null,
    };
  // Its download just ended well, the disk not read again yet: finishing, not interrupted.
  // Only for a few seconds: a partial folder left after that is said as it is (P8).
  if (partial && action?.state === "done" && justEnded(action)) return { kind: "running", action };
  if (partial) return { kind: "partial", done: partial.size_bytes };
  return { kind: "missing" };
}

/** One row per model of the catalog, then one per thing on the disk outside it: from what
 *  is on the disk and what runs. Nothing taking space is left unseen. `languages` names the
 *  language of a model for another one; until read, « (autre langue) ». */
export function modelRows(view: ModelsView, actions: ModelAction[], languages: Language[] = []): ModelRow[] {
  const { inventory, readiness } = view;
  const actionOf = (key: string) => actions.find((a) => a.kind === "model" && a.name === key) ?? null;
  const known = new Set(view.catalog.models.map((m) => m.key));
  const rows: ModelRow[] = view.catalog.models.map((model) => {
    const action = actionOf(model.key);
    return {
      key: model.key,
      model,
      purpose: forLanguage(model, readiness, languages),
      // A model for one language is needed only by the sessions of that language.
      required: model.required_by.includes(readiness.profile) && !otherLanguage(model, readiness),
      otherLanguage: otherLanguage(model, readiness) ? model.language : null,
      state: stateOf(model.key, inventory, action, model),
      last: action && action.state !== "running" ? action : null,
    };
  });
  const strays = [
    ...inventory.models.map((m) => m.key),
    ...inventory.partial_downloads.map((p) => p.key),
  ].filter((key, i, all) => !known.has(key) && all.indexOf(key) === i);
  for (const key of strays) {
    const action = actionOf(key);
    rows.push({
      key,
      model: null,
      purpose: "Hors catalogue",
      required: false,
      otherLanguage: null,
      state: stateOf(key, inventory, action, null),
      last: action && action.state !== "running" ? action : null,
    });
  }
  return rows;
}

/** An environment, said to the user. */
export function environmentState(env: EnvironmentInfo): string {
  if (!env.current) return "Ancienne version : ne fait que prendre de la place";
  return env.installed ? "Installé" : "Installation interrompue";
}

/** Where an environment's Python is, when that is worth saying: outside Coulisses (an
 *  install from before engine v1.7.0), it works as long as that Python stays in place. */
export function interpreterNote(env: EnvironmentInfo): string | null {
  return env.installed && env.interpreter_outside
    ? "Son Python est installé hors de Coulisses : il fonctionne tant que ce Python reste en place."
    : null;
}

/** uv's folders for the environments, as the list says them; an empty one is not shown. */
export function uvStoreRows(inventory: Inventory): { key: string; title: string; note: string; store: UvStore }[] {
  return inventory.uv_stores
    .filter((store) => store.size_bytes > 0)
    .map((store) =>
      store.kind === "python"
        ? { key: store.path, title: "Python des environnements", note: "Utilisé par les environnements de calcul", store }
        : {
            key: store.path,
            title: "Cache des installations",
            note: "Hors du total : ses fichiers sont partagés avec les environnements",
            store,
          },
    );
}

/** An environment that can be removed: one the processing does not use (an older one, or an
 *  interrupted install), and not being installed right now. */
export function removableEnvironment(env: EnvironmentInfo, actions: ModelAction[]): boolean {
  const installing = actions.some((a) => a.kind === "environment" && a.name === env.name && a.state === "running");
  return !installing && (!env.current || !env.installed);
}

/** The share done, 0 to 100; null while the total is unknown. */
export function percent(action: ModelAction): number | null {
  if (!action.total_bytes) return null;
  return Math.min(100, Math.round((action.done_bytes / action.total_bytes) * 100));
}

/** What the chain lacks, said in a sentence; null when all is there. Outside developer mode
 *  (`purposeOfKey` given, ADR 0051), a model is said by what it is for and an environment as
 *  the calculation tools, never by their names. */
export function readinessLine(
  readiness: Readiness,
  inventory: Inventory,
  purposeOfKey?: (key: string) => string | undefined,
  /** Under « Coulisses n'est pas encore prêt… »: only what lacks. */
  short = false,
): string | null {
  if (readiness.ready) return null;
  const parts = readiness.missing.map((piece) => {
    if (piece.environment)
      return purposeOfKey
        ? "les outils de calcul"
        : `l'environnement de calcul « ${piece.label || piece.environment} »`;
    const there = inventory.models.find((m) => m.key === piece.model);
    const purpose = piece.model ? purposeOfKey?.(piece.model) : undefined;
    // Outside developer mode, never the key: a model it cannot place is « un modèle ».
    const said = purposeOfKey
      ? purpose
        ? `le modèle « ${purpose} »`
        : "un modèle du traitement"
      : `le modèle « ${piece.model} »`;
    return piece.code === "model_altered" || (there && there.state !== "intact")
      ? `${said} (abîmé)`
      : said;
  });
  // An environment several stages need is said once. Nothing to name (the engine said not
  // ready without saying why): said all the same, never « il manque . » (P8).
  if (!parts.length)
    return short
      ? "Il manque une pièce du traitement."
      : "Les séances ne peuvent pas être traitées.";
  const lacking = [...new Set(parts)].join(", ");
  return short
    ? `Il manque ${lacking}.`
    : `Les séances ne peuvent pas être traitées : il manque ${lacking}.`;
}

/** The environments the chain lacks (not installed), once each however many stages need
 *  them: [name, its role as the engine says it, or "" when it does not]. */
export function missingEnvironments(
  readiness: Readiness,
  inventory: Inventory,
): [string, string][] {
  const found = new Map<string, string>();
  for (const piece of readiness.missing) {
    const name = piece.environment;
    if (!name || inventory.environments.some((e) => e.name === name && e.installed)) continue;
    found.set(name, found.get(name) || piece.label || "");
  }
  return [...found];
}

/** An environment's announced size (engine v1.15.0): an order of magnitude, null when the
 *  engine does not say it. */
export function environmentBytes(readiness: Readiness, name: string): number | null {
  const piece = readiness.missing.find((p) => p.environment === name);
  return piece?.announced_bytes ?? null;
}

/** A step whose models are all there and sound: said in one line, outside developer mode. */
export interface StepLine {
  purpose: string;
  size: number;
}

/** The engine's pieces as the page says them outside developer mode (ADR 0051): what the
 *  processing uses and is sound folds into one line per step, then one for the calculation
 *  tools (the environments and their Python); uv's cache, shared with them on the disk,
 *  is said in developer mode (the user's choice). A model the processing does not use is not shown while it is not on
 *  the disk; installed, it is said with its step (`old`), to be removed or replaced. Anything
 *  else keeps its own row, with its action: missing, downloading, interrupted, damaged,
 *  outside the catalog, an older or interrupted environment. Another language's models are
 *  said in the section « Langues » (ADR 0072), unless damaged or interrupted. Where an environment's Python
 *  lives is said in developer mode. */
export function quietRows(
  rows: ModelRow[],
  inventory: Inventory,
): {
  steps: StepLine[];
  /** Per step, the installed models the processing no longer uses. */
  old: Map<string, ModelRow[]>;
  tools: number | null;
  apart: ModelRow[];
  apartEnvironments: EnvironmentInfo[];
} {
  const steps: StepLine[] = [];
  const apart: ModelRow[] = [];
  const old = new Map<string, ModelRow[]>();
  // A download that ended well says nothing more: the model is as sound as one installed
  // before (it no longer keeps its own row until the next launch).
  const quietLast = (row: ModelRow) => row.last === null || row.last.state === "done";
  // Needed by the other engine only (ADR 0100): as much in use as the default one's.
  const inUse = new Set(inventory.models.filter((m) => m.required).map((m) => m.key));
  const sound = (row: ModelRow) =>
    (row.required || inUse.has(row.key)) &&
    row.state.kind === "installed" &&
    row.state.replacement === null &&
    quietLast(row);
  const needed = new Set(rows.filter((r) => r.required).map((r) => r.purpose));
  // A step folds only when every model it needs is sound: never two lines of one name.
  const unsoundStep = new Set(rows.filter((r) => r.required && !sound(r)).map((r) => r.purpose));
  for (const row of rows) {
    // Another language's model is said in « Langues » (installed, downloading, to add);
    // damaged or interrupted, it keeps its row here, with the space it takes.
    if (row.otherLanguage !== null && row.state.kind !== "altered" && row.state.kind !== "partial") continue;
    if (!row.required && !inUse.has(row.key) && quietLast(row)) {
      if (row.state.kind === "missing") continue; // not on the disk: nothing to say
      // Replaced by another (engine v1.10.0): an old one. An optional one keeps its row.
      if (row.state.kind === "installed" && row.state.replacement !== null && needed.has(row.purpose)) {
        old.set(row.purpose, [...(old.get(row.purpose) ?? []), row]);
        continue;
      }
    }
    if (!sound(row) || unsoundStep.has(row.purpose) || row.state.kind !== "installed") {
      apart.push(row);
      continue;
    }
    const step = steps.find((s) => s.purpose === row.purpose);
    if (step) step.size += row.state.size;
    else steps.push({ purpose: row.purpose, size: row.state.size });
  }
  const used = inventory.environments.filter((e) => e.current && e.installed);
  const stored = (kind: UvStore["kind"]) =>
    inventory.uv_stores
      .filter((store) => store.kind === kind)
      .reduce((sum, store) => sum + store.size_bytes, 0);
  const python = stored("python");
  return {
    steps,
    old,
    // Their Python is said with them, even when none is installed yet.
    tools:
      used.length || python > 0
        ? used.reduce((sum, e) => sum + e.size_bytes, 0) + python
        : null,
    apart,
    apartEnvironments: inventory.environments.filter((e) => !(e.current && e.installed)),
  };
}

/** The size of models, as one number. */
export function sizeOf(rows: ModelRow[]): number {
  return rows.reduce((sum, r) => sum + ("size" in r.state ? r.state.size : 0), 0);
}

/** A part of the space the processing takes on this Mac, for the bar of Réglages ›
 *  Transcription (ADR 0079, proposal B): by what it is for, never by a model's name (P6). */
export interface DiskPart {
  key: string;
  label: string;
  bytes: number;
}

/** The bar's parts, in the order of the processing: the transcription, each language on this
 *  Mac (its own models), who speaks when, the calculation tools. The words' alignment is
 *  said by the languages, whose own models it is. */
export function diskParts(
  steps: StepLine[],
  languages: { language: string; label: string; bytes: number | null }[],
  tools: number | null,
): DiskPart[] {
  const step = (purpose: string) =>
    steps.filter((s) => s.purpose === purpose).map((s) => ({ key: purpose, label: purpose, bytes: s.size }));
  const others = steps.filter(
    (s) => !["Transcription", "Alignement des mots", "Qui parle quand"].includes(s.purpose),
  );
  return [
    ...step("Transcription"),
    ...languages
      .filter((l): l is { language: string; label: string; bytes: number } => l.bytes !== null && l.bytes > 0)
      .map((l) => ({ key: `langue-${l.language}`, label: l.label, bytes: l.bytes })),
    ...step("Qui parle quand"),
    ...others.map((s) => ({ key: s.purpose, label: s.purpose, bytes: s.size })),
    ...(tools ? [{ key: "outils", label: "Outils de calcul", bytes: tools }] : []),
  ];
}

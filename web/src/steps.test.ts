// Run with `npm test` (Node's own test runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Engine, ModelAction, CatalogModel, EnvironmentInfo, InstalledEngineModel, MissingPiece, ModelsView } from "./api.ts";
import { engineStep, type ChoiceNotice, allLackingRunning, stillAsked, takesUpLacking, beyondLanguage, coveredByEverything, everythingMissing, lastModelsView, pendingNotices, settleReplacements, stepsChanged, updateNotices } from "./steps.ts";

const model = (key: string, over: Partial<CatalogModel> = {}): CatalogModel => ({
  key,
  stage: "transcribe",
  role: "transcription",
  description: "",
  announced_bytes: 2_470_000_000,
  repo: "r",
  revision: "v",
  licence: "l",
  terms_url: null,
  engine: null,
  required_by: ["chaine-retenue"],
  replaced_by: null,
  replacement_note: null,
  bundled: false,
  attribution: null,
  language: null,
  replacement_speedup: null,
  replacement_quality: null,
  replacement_memory_saved_bytes: null,
  replacement_evidence: null,
  ...over,
});

const there = (key: string, over: Partial<InstalledEngineModel> = {}): InstalledEngineModel => ({
  key,
  state: "intact",
  in_catalog: true,
  repo: null,
  revision: null,
  outdated: false,
  size_bytes: 4_700_000_000,
  downloaded_at: null,
  problem: null,
  required: true,
  replaced_by: null,
  ...over,
});

const env = (name: string, over: Partial<EnvironmentInfo> = {}): EnvironmentInfo => ({
  name,
  path: `/E/${name}-abc`,
  current: true,
  installed: true,
  size_bytes: 1_300_000_000,
  interpreter: null,
  interpreter_outside: false,
  label: "Calcul des modèles",
  stages: [],
  ...over,
});

const lacking = (over: Partial<MissingPiece>): MissingPiece => ({
  code: "model_missing",
  stage: "transcribe",
  model: null,
  environment: null,
  label: null,
  message: "",
  announced_bytes: null,
  ...over,
});

const view = (
  inventory: Partial<ModelsView["inventory"]>,
  missing: MissingPiece[] = [],
  models: CatalogModel[] = [],
): ModelsView => ({
  catalog: { models },
  inventory: {
    models_dir: "",
    envs_dir: "",
    models: [],
    partial_downloads: [],
    environments: [],
    uv_stores: [],
    total_bytes: 0,
    ...inventory,
  },
  readiness: { profile: "chaine-retenue", language: "fr", ready: missing.length === 0, missing },
  actions: [],
});

const NOTE = "Remplacé par sa version 8 bits, qui fait exactement le même travail.";
const OLD = model("asr-ancien", { required_by: [], replaced_by: "asr", replacement_note: NOTE, announced_bytes: 4_700_000_000 });
const MEASURED = {
  ...OLD,
  replacement_speedup: 1.7,
  replacement_quality: "same" as const,
  replacement_memory_saved_bytes: 1_600_000_000,
  replacement_evidence: "Banc ESLO2",
};

/** A friend after the update to engine v1.10.0: the old model there, the new one lacking,
 *  an environment from an older engine left behind. */
const afterUpdate = view(
  {
    models: [there("asr-ancien", { required: false, replaced_by: "asr" }), there("align")],
    environments: [env("torch"), env("diarizen", { path: "/E/diarizen-vieux", current: false, installed: false })],
  },
  [lacking({ model: "asr" }), lacking({ model: "asr", stage: "align" })],
  [MEASURED, model("asr")],
);

/** The notices that ask a choice in the update window (not what the processing lacks). */
const choiceNotices = (v: ModelsView): ChoiceNotice[] =>
  updateNotices(v).filter((n): n is ChoiceNotice => n.kind !== "install");

test("after the update: one update at a time, the replacement first, each with two ways out", () => {
  const notices = choiceNotices(afterUpdate);
  assert.deepEqual(notices.map((n) => [n.kind, n.choices.map((c) => c.kind)]), [
    ["replacement", ["replace", "later"]],
    ["cleanup", ["removeEnvironments", "keep"]],
  ]);
  const [replacement] = notices;
  assert.equal(replacement.title, "Un nouveau modèle de transcription");
  assert.equal(replacement.explanation, "Plus léger, il remplace celui que vous utilisez. D'ici là, les séances attendent.");
  assert.deepEqual([replacement.download, replacement.remove], [["asr"], ["asr-ancien"]]);
  // The one in use, then its successor, by what they are for (P6).
  assert.deepEqual(replacement.tiles.map((t) => [t.role, t.piece, t.name, t.bytes]), [
    ["old", "transcribe", "Actuel", 4_700_000_000],
    ["new", "transcribe", "Nouveau", 2_470_000_000],
  ]);
  // The recommended way out says what it does before it is done: the size downloaded.
  assert.equal(replacement.choices[0].recommended, true);
  assert.equal(replacement.choices[0].label, "Remplacer · 2,5 Go");
  assert.equal(replacement.choices[1].label, "Plus tard");
});

test("three figures from the engine's measures; its sentence only when it gave none", () => {
  const [replacement] = choiceNotices(afterUpdate);
  assert.deepEqual(replacement.gains, [
    { label: "Traitement d'une séance", value: "×1,7" },
    { label: "Poids", value: "−2,2 Go" },
    { label: "Qualité", value: "identique" },
  ]);
  assert.equal(replacement.note, null);
  assert.equal(replacement.evidence, "Banc ESLO2");
  // Before engine v1.11.0: the weight from the catalog, and the engine's sentence.
  const [unmeasured] = choiceNotices({ ...afterUpdate, catalog: { models: [OLD, model("asr")] } });
  assert.deepEqual(unmeasured.gains, [{ label: "Poids", value: "−2,2 Go" }]);
  // The successor missing from the catalog: still the measures, which are the old one's.
  const [alone] = choiceNotices({ ...afterUpdate, catalog: { models: [MEASURED] } });
  assert.deepEqual(alone.gains.map((g) => g.label), ["Traitement d'une séance", "Qualité"]);
});

test("a figure that is not a gain is not said as one", () => {
  const slower = { ...MEASURED, replacement_speedup: 0.7, announced_bytes: 1_000_000_000 };
  const [notice] = choiceNotices({ ...afterUpdate, catalog: { models: [slower, model("asr")] } });
  assert.deepEqual(notice.gains.slice(0, 2), [
    { label: "Traitement d'une séance", value: "plus lente" },
    { label: "Poids", value: "+1,5 Go" },
  ]);
});

test("the new one already there: remove the old one, or keep it for good", () => {
  const v = view(
    { models: [there("asr-ancien", { required: false, replaced_by: "asr" }), there("asr")] },
    [],
    [MEASURED, model("asr")],
  );
  const [notice] = choiceNotices(v);
  assert.equal(notice.title, "L'ancien modèle de transcription ne sert plus");
  assert.deepEqual(notice.tiles.map((t) => [t.role, t.name]), [["old", "Ancien modèle"]]);
  assert.deepEqual(notice.choices.map((c) => [c.kind, c.label]), [
    ["removeOld", "Libérer 4,7 Go"],
    ["keep", "Le garder"],
  ]);
  // Its own id: keeping the old one for good does not hide a later « Remplacer ».
  assert.equal(notice.id, "ancien:asr-ancien:asr");
});

test("an update keeps its id while it is the same; one kept for good is not asked again", () => {
  const notices = updateNotices(afterUpdate);
  assert.deepEqual(notices.map((n) => n.id), ["remplacement:asr-ancien:asr", "nettoyage:diarizen-vieux"]);
  assert.deepEqual(pendingNotices(notices, ["nettoyage:diarizen-vieux"]).map((n) => n.kind), ["replacement"]);
});

test("what the processing lacks besides: one update, drawn by the « Ce qui manque » window", () => {
  const v = view({ models: [there("asr")] }, [
    lacking({ model: "voix", stage: "diarize" }),
    lacking({ code: "environment_missing", environment: "torch", label: "Calcul des modèles" }),
    lacking({ code: "environment_missing", stage: "align", environment: "torch" }),
  ], [model("voix", { stage: "diarize", announced_bytes: 300_000_000 })]);
  const [notice] = updateNotices(v);
  assert.equal(notice.kind, "install");
  assert.equal(notice.kind === "install" && notice.welcome, false);
  assert.deepEqual([notice.download, notice.install], [["voix"], ["torch"]]);
});

test("nothing installed yet: the onboarding", () => {
  const [notice] = updateNotices(view({}, [lacking({ model: "asr" })], [model("asr")]));
  assert.equal(notice.kind === "install" && notice.welcome, true);
});

test("only a model the app ships is installed (engine v1.15.0): still the first launch", () => {
  const shipped = model("voix", { bundled: true, announced_bytes: 30_000_000 });
  const [notice] = updateNotices(
    view(
      { models: [there("voix")] },
      [lacking({ model: "asr" }), lacking({ code: "environment_missing", stage: "diarize", environment: "torch", announced_bytes: 1_400_000_000 })],
      [model("asr"), shipped],
    ),
  );
  assert.equal(notice.kind === "install" && notice.welcome, true);
});

test("a model of the user's own on this Mac: what lacks, not the onboarding", () => {
  const [notice] = updateNotices(view({ models: [there("align")] }, [lacking({ model: "asr" })], [model("asr"), model("align", { bundled: false })]));
  assert.equal(notice.kind === "install" && notice.welcome, false);
  // An engine before v1.15.0 says nothing of « bundled »: a model there is the user's own.
  const [older] = updateNotices(view({ models: [there("align")] }, [lacking({ model: "asr" })], [model("asr"), model("align")]));
  assert.equal(older.kind === "install" && older.welcome, false);
});

test("a damaged model is left to the settings; all done, nothing is asked", () => {
  assert.deepEqual(updateNotices(view({ models: [there("voix", { state: "altered" })] }, [lacking({ code: "model_altered", model: "voix" })])), []);
  assert.deepEqual(updateNotices(view({ models: [there("asr")], environments: [env("torch")] })), []);
});

test("an old environment says what it frees, without its technical name", () => {
  const [, old] = choiceNotices(afterUpdate);
  assert.equal(old.title, "Une ancienne version reste sur ce Mac");
  assert.deepEqual(old.tiles.map((t) => [t.name, t.bytes]), [["Outils de calcul, ancienne version", 1_300_000_000]]);
  assert.equal(old.choices[0].label, "Libérer 1,3 Go");
  assert.deepEqual(old.removeEnvironments, ["/E/diarizen-vieux"]);
});

const action = (state: "running" | "failed" | "cancelled" | "done", started_at = "t2") => ({
  kind: "model" as const,
  name: "asr",
  state,
  started_at,
});

test("a chosen replacement removes the old model only once the new one is installed", () => {
  const pending = [{ id: "r", remove: ["asr-ancien"], when: ["asr"], before: [] }];
  const downloading = view({ models: [there("asr-ancien")] });
  // Still downloading: nothing yet, it waits.
  assert.deepEqual(settleReplacements(pending, downloading, [action("running")]), { ready: [], left: pending });
  // Failed or stopped: dropped, the old one stays.
  assert.deepEqual(settleReplacements(pending, downloading, [action("failed")]), { ready: [], left: [] });
  assert.deepEqual(settleReplacements(pending, downloading, [action("cancelled")]), { ready: [], left: [] });
  // Installed but damaged: not yet.
  const damaged = view({ models: [there("asr-ancien"), there("asr", { state: "altered" })] });
  assert.deepEqual(settleReplacements(pending, damaged, [action("done")]).ready, []);
  // Installed and intact: the old one can go.
  const installed = view({ models: [there("asr-ancien"), there("asr")] });
  assert.deepEqual(settleReplacements(pending, installed, [action("done")]), { ready: pending, left: [] });
});

test("a download that failed before the choice says nothing about this one", () => {
  const pending = [{ id: "r", remove: ["asr-ancien"], when: ["asr"], before: ["t1"] }];
  const downloading = view({ models: [there("asr-ancien")] });
  assert.deepEqual(settleReplacements(pending, downloading, [action("failed", "t1")]).left, pending);
});

test("several replacements settle each on its own", () => {
  const a = { id: "a", remove: ["x-ancien"], when: ["x"], before: [] };
  const b = { id: "b", remove: ["y-ancien"], when: ["y"], before: [] };
  const v = view({ models: [there("x")] });
  assert.deepEqual(settleReplacements([a, b], v, [{ ...action("running"), name: "y" }]), { ready: [a], left: [b] });
});

test("a speed that rounds to the same is said so", () => {
  const same = { ...MEASURED, replacement_speedup: 1.02 };
  const [notice] = choiceNotices({ ...afterUpdate, catalog: { models: [same, model("asr")] } });
  assert.deepEqual(notice.gains[0], { label: "Traitement d'une séance", value: "aussi rapide" });
});

test("the last reading is kept, for the Transcription tab to open at once", () => {
  (globalThis as { window?: EventTarget }).window ??= new EventTarget();
  assert.equal(lastModelsView(), null);
  const read = { catalog: { models: [] }, actions: [] } as unknown as ModelsView;
  stepsChanged(read);
  assert.equal(lastModelsView(), read);
});

/** A new install: nothing of the engine on this Mac. */
const fresh = view(
  {},
  [
    lacking({ model: "asr" }),
    lacking({ model: "align-fr", stage: "align" }),
    lacking({ model: "voix", stage: "diarize" }),
    lacking({ code: "environment_missing", stage: "diarize", environment: "diarizen", label: "Calcul des voix" }),
  ],
  [model("asr"), model("align-fr", { announced_bytes: 1_260_000_000 }), model("voix", { announced_bytes: 30_000_000 })],
);

test("the first launch: the onboarding, with what it downloads", () => {
  const [welcome] = updateNotices(fresh);
  assert.equal(welcome.kind === "install" && welcome.welcome, true);
  assert.deepEqual(welcome.download, ["asr", "align-fr", "voix"]);
  assert.equal(updateNotices(afterUpdate).some((n) => n.kind === "install" && n.welcome), false);
});

test("« Voir ce qui manque » takes everything the chain lacks, not only a language's models", () => {
  const all = everythingMissing(fresh, [], ["align-en"]);
  assert.deepEqual(all?.download, ["asr", "align-fr", "voix", "align-en"]);
  assert.deepEqual(all?.install, ["diarizen"]);
  // An environment's size is not known before it installs: « plus de ».
  assert.equal(all?.bytes, 3_760_000_000);
  assert.equal(all?.more, true);
});

test("what already downloads is not asked again; nothing left, nothing offered", () => {
  const running = (kind: "model" | "environment", name: string) => ({
    kind,
    name,
    state: "running" as const,
    done_bytes: 0,
    total_bytes: null,
    error: null,
    code: null,
    detail: null,
    terms_url: null,
    started_at: "2026-11-10T10:00:00Z",
    finished_at: null,
  });
  const some = everythingMissing(fresh, [running("model", "asr"), running("environment", "diarizen")]);
  assert.deepEqual(some?.download, ["align-fr", "voix"]);
  assert.equal(some?.more, false);
  assert.equal(some?.bytes, 1_290_000_000);
  assert.equal(everythingMissing(view({})), null);
});

test("engine v1.15.0 sizes an environment: « environ », not « plus de »", () => {
  const sized = view(
    {},
    [
      lacking({ model: "voix", stage: "diarize" }),
      lacking({ code: "environment_missing", stage: "diarize", environment: "diarizen", announced_bytes: 900_000_000 }),
    ],
    [model("voix", { announced_bytes: 30_000_000 })],
  );
  const all = everythingMissing(sized);
  assert.equal(all?.bytes, 930_000_000);
  assert.equal(all?.more, false);
  assert.equal(all?.approximate, true);
});

test("a model without an announced size: « plus de », never a figure too low", () => {
  const unsized = view({}, [lacking({ model: "x" })], [model("x", { announced_bytes: null as unknown as number })]);
  assert.equal(everythingMissing(unsized)?.more, true);
});

test("a waiting session: « Voir ce qui manque » only when more than its language lacks", () => {
  const all = everythingMissing(fresh);
  assert.equal(beyondLanguage(all, ["asr", "align-fr"]), true);
  const onlyLanguage = everythingMissing(view({}, [lacking({ model: "align-en", stage: "align" })], [model("align-en")]));
  assert.equal(beyondLanguage(onlyLanguage, ["align-en"]), false);
  assert.equal(beyondLanguage(null, []), false);
});

test("a row gives way to « Voir ce qui manque » only with nothing of its own to say", () => {
  const all = everythingMissing(fresh);
  const row = (over: object = {}) => ({ key: "asr", state: { kind: "missing" }, last: null, ...over });
  assert.equal(coveredByEverything(all, row(), false), true);
  // A failed download, a replacement, a partial file: their row stays.
  assert.equal(coveredByEverything(all, row({ last: { state: "failed" } }), false), false);
  assert.equal(coveredByEverything(all, row(), true), false);
  assert.equal(coveredByEverything(all, row({ state: { kind: "partial" } }), false), false);
  assert.equal(coveredByEverything(null, row(), false), false);
});

test("« en cours » only when everything that lacks downloads; a damaged model keeps it said", () => {
  const act = (kind: "model" | "environment", name: string) => ({
    kind, name, state: "running" as const, done_bytes: 0, total_bytes: null, error: null, code: null,
    detail: null, terms_url: null, started_at: "2026-11-10T10:00:00Z", finished_at: null,
  });
  const every = [act("model", "asr"), act("model", "align-fr"), act("model", "voix"), act("environment", "diarizen")];
  assert.equal(allLackingRunning(fresh, every), true);
  assert.equal(allLackingRunning(fresh, every.slice(1)), false);
  const damaged = view({}, [lacking({ code: "model_altered", model: "asr" })]);
  assert.equal(allLackingRunning(damaged, [act("model", "asr")]), false);
});

test("a waiting session stays « il manque » while what it lacks downloads", () => {
  const running = { kind: "model" as const, name: "voix", state: "running" as const, done_bytes: 0, total_bytes: null,
    error: null, code: null, detail: null, terms_url: null, started_at: "2026-11-10T10:00:00Z", finished_at: null };
  const withRunning = { ...fresh, actions: [running] };
  assert.equal(beyondLanguage(everythingMissing(withRunning, [], []), ["asr", "align-fr"]), true);
});

test("« Ce qui manque » closed: later, even if what lacks changed while it was open", () => {
  const before = updateNotices(view({ models: [there("asr")] }, [lacking({ model: "voix", stage: "diarize" }), lacking({ code: "environment_missing", environment: "torch" })], [model("voix")]));
  const after = updateNotices(view({ models: [there("asr")] }, [lacking({ code: "environment_missing", environment: "torch" })], [model("voix")]));
  assert.notEqual(before[0].id, after[0].id);
  assert.equal(stillAsked(after, [], null, false).length, 1);
  assert.deepEqual(stillAsked(after, [], null, true), []);
  // A replacement still comes after it.
  assert.deepEqual(stillAsked([...after, ...choiceNotices(afterUpdate)], [], null, true).map((n) => n.kind), ["replacement", "cleanup"]);
});

test("several old versions: one tile each, no arrow between them, « Les garder »", () => {
  const [cleanup] = choiceNotices(
    view({ environments: [env("torch", { path: "/E/torch-vieux", current: false }), env("diarizen", { path: "/E/diarizen-vieux", current: false })] }),
  );
  assert.equal(cleanup.kind, "cleanup");
  assert.equal(cleanup.title, "D'anciennes versions restent sur ce Mac");
  assert.equal(cleanup.tiles.length, 2);
  assert.ok(cleanup.tiles.every((t) => t.role === "old"));
  assert.deepEqual(cleanup.choices.map((c) => c.label), ["Libérer 2,6 Go", "Les garder"]);
});

test("after the onboarding, no « Ce qui manque » opens behind it", () => {
  // The first models downloaded during the onboarding: no longer a first launch.
  const [lacks] = updateNotices(view({ models: [there("voix")] }, [lacking({ model: "asr" })], [model("asr"), model("voix")]));
  assert.equal(lacks.kind === "install" && lacks.welcome, false);
  // While the onboarding is open: not taken up behind it.
  assert.equal(takesUpLacking(true, lacks, true, false), false);
  // Closed (« later » for the session), or the window closed: never.
  assert.equal(takesUpLacking(true, lacks, false, true), false);
  assert.equal(takesUpLacking(false, lacks, false, false), false);
  // At a later launch, the window open on it: taken up.
  assert.equal(takesUpLacking(true, lacks, false, false), true);
});

const engine = (profile: string, more: Partial<Engine>): Engine => ({
  profile,
  label: profile,
  summary: "",
  minutes_per_audio_hour: 6,
  minutes_measured: false,
  default: false,
  state: "update",
  ready: false,
  missing: [],
  download_bytes: 0,
  outdated: [],
  replaced: [],
  own_bytes: 1,
  removable: true,
  ...more,
});

test("both engines lack the same new model: one update, its size counted once", () => {
  const piece = lacking({ model: "asr", announced_bytes: 2_470_000_000 });
  const engines = [engine("Précis", { missing: [piece] }), engine("Rapide", { missing: [piece] })];
  const notices = updateNotices(afterUpdate, engines);
  assert.deepEqual(notices.map((n) => n.kind), ["engine", "cleanup"]);
  const [update] = notices as ChoiceNotice[];
  assert.equal(update.title, "Mettre à jour le moteur");
  assert.equal(update.explanation, "Sans cette mise à jour, les séances ne sont plus traitées.");
  assert.equal(update.choices[0].label, "Mettre à jour · 2,5 Go");
  assert.deepEqual([update.download, update.remove, update.renew], [["asr"], ["asr-ancien"], []]);
  assert.deepEqual(update.gains.map((g) => g.value), ["×1,7", "−2,2 Go", "identique"]);
});

test("a model of an old revision still processes: renewed, and what that risks is said", () => {
  const v = view({ models: [there("asr")] }, [], [model("asr")]);
  const engines = [
    engine("Précis", { ready: true, outdated: ["asr"] }),
    engine("Rapide", { state: "installed", ready: true }),
  ];
  const [update] = updateNotices(v, engines) as ChoiceNotice[];
  assert.equal(update.title, "Mettre à jour le moteur précis");
  assert.equal(update.explanation, "");
  assert.match(update.note ?? "", /supprimé d'abord/);
  assert.deepEqual([update.download, update.remove, update.renew], [[], [], ["asr"]]);
  // Up to date: nothing asked.
  assert.deepEqual(updateNotices(v, [engines[1]]), []);
});

test("the engine's update: back to the choices when something was refused, done only once it is", () => {
  const piece = lacking({ model: "asr", announced_bytes: 1 });
  const tools = lacking({ code: "environment_missing", environment: "torch", model: null });
  const engines = [engine("Précis", { missing: [piece, tools] })];
  const notices = updateNotices(afterUpdate, engines);
  const update = notices[0] as ChoiceNotice;
  const asr = (state: ModelAction["state"]) => ({ kind: "model" as const, name: "asr", state });
  const torch = { kind: "environment" as const, name: "torch", state: "done" as const };
  assert.equal(engineStep(update, notices, [asr("running")], ["asr-ancien"]), "running");
  assert.equal(engineStep(update, notices, [asr("failed"), torch], []), "stopped");
  // The tools were refused: never « fini » for what was asked alone.
  assert.equal(engineStep(update, notices, [asr("done")], []), "again");
  // All there, the engine not read again yet; then its old model on its way out.
  assert.equal(engineStep(update, notices, [asr("done"), torch], []), "settling");
  assert.equal(engineStep(update, [], [asr("done"), torch], ["asr-ancien"]), "settling");
  // The page reloaded meanwhile: the update is over, its old model asked about apart.
  assert.equal(engineStep(update, [], [asr("done"), torch], []), "done");
  // An old piece gone, the rest refused or never asked: not « fait ».
  assert.equal(engineStep(update, [], [asr("done")], []), "again");
});

test("no old tool offered to free while the engine still lacks one", () => {
  const tools = lacking({ code: "environment_missing", environment: "diarizen", model: null });
  const kinds = (engines: Engine[]) => updateNotices(afterUpdate, engines).map((n) => n.kind);
  assert.ok(!kinds([engine("Précis", { missing: [tools] })]).includes("cleanup"));
  // Left by an older engine, once nothing lacks: offered.
  assert.ok(kinds([]).includes("cleanup"));
});

test("the window opens at launch only when something is left and nothing is busy", async () => {
  const { opensAtLaunch } = await import("./steps.ts");
  type Notice = Parameters<typeof opensAtLaunch>[0][number];
  const engineLeft = [{ kind: "engine" } as Notice];
  const modelLeft = [{ kind: "replacement" } as Notice];
  const idle = [{ job_state: "succeeded" }];
  assert.equal(opensAtLaunch(engineLeft, [], idle, null, false), true);
  assert.equal(opensAtLaunch([], [], idle, null, false), false);
  assert.equal(opensAtLaunch(engineLeft, [], idle, { state: "recording" }, false), false);
  assert.equal(opensAtLaunch(engineLeft, [], idle, "unknown", false), false);
  assert.equal(opensAtLaunch(engineLeft, [], idle, null, true), false);
  // A processing holds the engine's, not a model's; unread sessions hold it too.
  assert.equal(opensAtLaunch(engineLeft, [], [{ job_state: "running" }], null, false), false);
  assert.equal(opensAtLaunch(engineLeft, [], null, null, false), false);
  assert.equal(opensAtLaunch(modelLeft, [], [{ job_state: "running" }], null, false), true);
  assert.equal(opensAtLaunch(modelLeft, [{ state: "running" } as ModelAction], idle, null, false), false);
});

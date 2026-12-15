import assert from "node:assert/strict";
import { test } from "node:test";
import type { Engine, MissingPiece, ModelsView } from "./api.ts";
import { engineCardDue, engineChoice, engineName, engineOf, hourTime, included, installedEngines, viewFor, waitsForUpdate, weaker } from "./engines.ts";

const engine = (profile: string, more: Partial<Engine> = {}): Engine => ({
  profile,
  label: profile,
  summary: "",
  minutes_per_audio_hour: 6,
  default: false,
  state: "installed",
  ready: true,
  missing: [],
  download_bytes: 0,
  outdated: [],
  replaced: [],
  own_bytes: 1,
  removable: true,
  ...more,
});
const a = engine("a", { default: true });
const b = engine("b", { own_bytes: 0, minutes_per_audio_hour: 2.7 });

test("a session takes its own engine, else the default one", () => {
  assert.equal(engineOf([a, b], { profile: null }), a);
  assert.equal(engineOf([a, b], { profile: "b" }), b);
  assert.equal(engineOf([a, b], { profile: "gone" }), undefined);
});

test("an engine with nothing of its own is included, never when alone", () => {
  assert.equal(included(b, [a, b]), true);
  assert.equal(included(a, [a, b]), false);
  assert.equal(included(b, [b]), false);
});

test("an engine to update is still there, one to install is not", () => {
  const states = [engine("a", { state: "to_install" }), engine("b", { state: "update" })];
  assert.deepEqual(installedEngines(states).map((e) => e.profile), ["b"]);
});

test("the time is whole minutes; the widest gap is said, or nothing", () => {
  assert.equal(hourTime(b), "3 min");
  const strong = { ...a, strengths: [{ label: "Table", score: 3 }, { label: "Visio", score: 3 }] };
  const weak = { ...b, strengths: [{ label: "Table", score: 1 }, { label: "Visio", score: 3 }] };
  assert.equal(weaker(strong, weak), "Table");
  assert.equal(weaker(a, b), null);
});

test("an engine not on this Mac can be left for the one that is", () => {
  const absent = engine("a", { default: true, state: "to_install" });
  assert.deepEqual(engineChoice([absent, b], absent), [absent, b]);
  assert.equal(engineChoice([absent, b], b), null);
  assert.equal(engineChoice([a, b], undefined), null);
  assert.deepEqual(engineChoice([a, b], b), [a, b]);
});

test("the models' view takes what the chosen engine lacks", () => {
  const view = { readiness: { profile: "a", ready: true, missing: [] } } as unknown as ModelsView;
  const piece = { model: "m" } as unknown as MissingPiece;
  assert.deepEqual(viewFor(view, [piece]).readiness.missing, [piece]);
  assert.equal(viewFor(view, [piece]).readiness.ready, false);
  assert.equal(viewFor(view, []).readiness.ready, true);
});

test("a session waits for its engine's update, not for its language alone", () => {
  const lacking = [{ code: "model_missing", model: "new", environment: null }] as MissingPiece[];
  const stuck = engine("a", { default: true, state: "update", ready: false, missing: lacking });
  const wait = (model: string) => ({
    reason: "model_missing" as const,
    language: "fr",
    label: null,
    missing_models: [model],
    download_bytes: 0,
    missing_environments: [],
    altered_models: [],
  });
  const session = { profile: null, job_state: "queued" as const, processing_starts_at: null, processing_waits_for: wait("new") };
  assert.equal(waitsForUpdate([stuck, b], session), true);
  assert.equal(waitsForUpdate([stuck, b], { ...session, processing_waits_for: wait("english") }), false);
  assert.equal(waitsForUpdate([stuck, b], { ...session, profile: "b" }), false);
  // It still processes: nothing waits.
  assert.equal(waitsForUpdate([{ ...stuck, ready: true }, b], session), false);
  // In the two minutes after an import, before it waits for anything.
  const imported = { ...session, processing_waits_for: null };
  assert.equal(waitsForUpdate([stuck, b], { ...imported, processing_starts_at: "2026-12-15T10:00:00Z" }), true);
  assert.equal(waitsForUpdate([stuck, b], imported), false);
});

test("the card comes back the next day, or when one more session waits", () => {
  assert.equal(engineCardDue(null, "2026-12-15", 0), true);
  const aside = { day: "2026-12-15", waiting: 1 };
  assert.equal(engineCardDue(aside, "2026-12-15", 1), false);
  assert.equal(engineCardDue(aside, "2026-12-15", 2), true);
  assert.equal(engineCardDue(aside, "2026-12-16", 0), true);
});

test("the engine is named only when it is one of two", () => {
  assert.equal(engineName([a], [a, b]), "moteur a");
  assert.equal(engineName([a, b], [a, b]), "moteur");
  assert.equal(engineName([a], [a]), "moteur");
});

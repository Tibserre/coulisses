// Run with `npm test` (Node's own test runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { StageView } from "./api.ts";
import {
  attendeesOf,
  fewerAttendees,
  lineSlides,
  finishingOver,
  processingDiscs,
  processingLine,
  rollDigits,
  shownMinutes,
  stepValue,
  toggleAttendee,
} from "./processing.ts";

const stage = (
  name: string,
  state: StageView["state"],
  progress: [number, number] | null = null,
): StageView =>
  ({
    stage: name,
    label: name,
    state,
    progress: progress
      ? { phase: "", done: progress[0], total: progress[1], unit: "s" }
      : null,
  }) as StageView;

test("the text disc weighs the transcription three times the alignment", () => {
  const d = processingDiscs(
    [
      stage("transcribe", "succeeded"),
      stage("align", "running", [1, 2]),
      stage("diarize", "pending"),
    ],
    3600,
  );
  assert.equal(d.text, (3 + 0.5) / 4);
  assert.equal(d.voices, 0);
  assert.equal(d.joining, false);
});

test("both done: who said what joins them", () => {
  const d = processingDiscs(
    [
      stage("transcribe", "succeeded"),
      stage("align", "succeeded"),
      stage("diarize", "succeeded"),
      stage("attribute", "running"),
    ],
    3600,
  );
  assert.equal(d.joining, true);
  assert.equal(d.minutesLeft, 1);
});

test("a stage without progress counts as not started, and no length says no time", () => {
  const d = processingDiscs(
    [stage("transcribe", "running"), stage("diarize", "stalled", [5, 10])],
    null,
  );
  assert.equal(d.text, 0);
  assert.equal(d.voices, 0.5);
  assert.equal(d.stalled, true);
  assert.equal(d.minutesLeft, null);
});

test("what is left is what the slower one has left", () => {
  const d = processingDiscs(
    [
      stage("transcribe", "running", [1, 4]),
      stage("align", "pending"),
      stage("diarize", "succeeded"),
    ],
    3600,
  );
  // No history: about ten minutes per hour, the transcription three quarters of the text.
  assert.equal(d.minutesLeft, Math.round(7.5 * 0.75 + 2.5));
});

const since = (s: StageView, minutes: number, now: number): StageView =>
  ({ ...s, started_at: new Date(now - minutes * 60000).toISOString() }) as StageView;

test("the pace learned on this Mac comes first, then what the stage shows", () => {
  const now = Date.parse("2026-12-11T10:00:00Z");
  const pace = { diarize: 20, attribute: 1 };
  // Not started: the learned pace alone, for two hours of audio.
  const before = processingDiscs([stage("diarize", "pending"), stage("attribute", "pending")], 7200, null, pace, now);
  assert.equal(before.minutesLeft, 2 * 20 + 2 * 1);
  // Half done in 30 min: it shows 30 more; learned says 20; half and half.
  const half = processingDiscs(
    [since(stage("diarize", "running", [1, 2]), 30, now)],
    7200,
    null,
    pace,
    now,
  );
  // What it shows weighs the share squared: a quarter.
  assert.equal(half.minutesLeft, Math.round(0.25 * 30 + 0.75 * 20));
  // Stale, or under way with no start known: the learned pace alone, all of it.
  const stale = { ...since(stage("diarize", "running", [1, 2]), 30, now), stale: true } as StageView;
  assert.equal(processingDiscs([stale], 7200, null, pace, now).minutesLeft, 40);
  assert.equal(
    processingDiscs([stage("diarize", "stalled", [1, 2])], 7200, null, pace, now).minutesLeft,
    20,
  );
});

test("with no history, the engine's own time is taken (ADR 0100)", () => {
  const stages = [stage("transcribe", "pending"), stage("align", "pending"), stage("diarize", "pending")];
  assert.equal(processingDiscs(stages, 7200, null, {}, undefined, 6).minutesLeft, 12);
  // What this Mac learned still comes first.
  assert.equal(processingDiscs(stages, 7200, null, { diarize: 10 }, undefined, 3).minutesLeft, 20);
});

test("a stage with no history keeps about ten minutes per hour", () => {
  const d = processingDiscs([stage("diarize", "pending")], 3600, null, { transcribe: 4 });
  assert.equal(d.minutesLeft, 10);
});

test("a stage under way never fills its disc: only its end does", () => {
  const d = processingDiscs([stage("diarize", "running", [95, 95])], 3600);
  assert.equal(d.voices, 0.9);
  assert.equal(
    processingDiscs([stage("diarize", "succeeded")], 3600).voices,
    1,
  );
});

test("a disc never goes back when the engine counts a new phase from zero", () => {
  const d = processingDiscs(
    [
      stage("transcribe", "running", [10, 100]),
      stage("align", "pending"),
      stage("diarize", "running", [0, 95]),
    ],
    3600,
    { text: 0.05, voices: 0.9 },
  );
  assert.equal(d.voices, 0.9);
  assert.equal(d.text, (3 * 0.1) / 4);
});

test("the text disc goes on from the transcription to the alignment", () => {
  const d = processingDiscs(
    [
      stage("transcribe", "succeeded"),
      stage("align", "running", [100, 100]),
      stage("diarize", "running", [1, 2]),
    ],
    3600,
  );
  assert.equal(d.text, (3 + 0.9) / 4);
});

const phase = (step: number, steps: number, done: number, total: number) =>
  ({
    stage: "diarize",
    label: "diarize",
    state: "running",
    progress: { phase: "", done, total, unit: "windows", step, steps },
  }) as StageView;

test("the voices disc goes through the phases the engine counts, each a part", () => {
  const at = (s: StageView) => processingDiscs([s], 3600).voices;
  assert.equal(at(phase(1, 3, 0, 95)), 0);
  assert.equal(at(phase(1, 3, 95, 95)), 1 / 3);
  assert.equal(at(phase(2, 3, 19, 95)), (1 + 0.2) / 3);
  // The last phase done still stops short of full: only the end of the stage fills it.
  assert.equal(at(phase(3, 3, 1, 1)), 0.9);
});

test("a phase more, and the disc waits rather than go back", () => {
  const before = processingDiscs([phase(3, 3, 1, 1)], 3600);
  const after = processingDiscs([phase(4, 4, 0, 1)], 3600, before);
  assert.equal(after.voices, 0.9);
});

test("phases left out, or out of range, are read as one", () => {
  const at = (step: number | null, steps: number | null) =>
    processingDiscs(
      [
        {
          stage: "diarize",
          label: "diarize",
          state: "running",
          progress: {
            phase: "",
            done: 1,
            total: 2,
            unit: "windows",
            step,
            steps,
          },
        } as StageView,
      ],
      3600,
    ).voices;
  assert.equal(at(null, null), 0.5);
  // A step past the count is the last one.
  assert.equal(at(5, 3), (2 + 0.5) / 3);
});

test("a rerun waiting: what is to redo is empty, what is kept is full", () => {
  const redo = (name: string): StageView =>
    ({ ...stage(name, "succeeded"), stale: true }) as StageView;
  const d = processingDiscs(
    [redo("transcribe"), redo("align"), stage("diarize", "succeeded")],
    3600,
  );
  assert.equal(d.text, 0);
  assert.equal(d.voices, 1);
  assert.equal(d.joining, false);
});

test("the wait for the people present is counted down, never below zero", async () => {
  const { secondsLeft, waitLeft } = await import("./processing.ts");
  const now = Date.parse("2026-10-29T10:00:00Z");
  assert.equal(secondsLeft("2026-10-29T10:01:40Z", now), 100);
  assert.equal(secondsLeft("2026-10-29T09:59:00Z", now), 0);
  assert.equal(secondsLeft("pas une date", now), 0);
  assert.equal(waitLeft(100), "Démarre seul dans 1:40");
  assert.equal(waitLeft(9), "Démarre seul dans 0:09");
  assert.equal(waitLeft(0), "Le traitement démarre.");
});

test("the people present are a number first, some of them named if wanted", async () => {
  const { attendeesOf } = await import("./processing.ts");
  assert.deepEqual(attendeesOf(5, []), { ids: [], count: 5, unnamed: 5 });
  assert.deepEqual(attendeesOf(5, [1, 2]), { ids: [1, 2], count: 5, unnamed: 3 });
  assert.deepEqual(attendeesOf(2, [1, 2, 3]), { ids: [1, 2, 3], count: 3, unnamed: null });
  assert.deepEqual(attendeesOf(0, []), { ids: [], count: 0, unnamed: null });
  assert.deepEqual(attendeesOf(-1, []), { ids: [], count: 0, unnamed: null });
});

test("one fewer takes an unnamed place first, then the last one checked", () => {
  assert.deepEqual(fewerAttendees({ ids: [1, 2], count: 4 }), { ids: [1, 2], count: 3 });
  assert.deepEqual(fewerAttendees({ ids: [1, 2], count: 2 }), { ids: [1], count: 1 });
  assert.deepEqual(fewerAttendees({ ids: [], count: 0 }), { ids: [], count: 0 });
});

test("checking someone when every place has a name raises the number", () => {
  const checked = toggleAttendee({ ids: [1, 2], count: 2 }, 3);
  assert.equal(attendeesOf(checked.count, checked.ids).count, 3);
  // Unchecked: the place stays, unnamed.
  assert.deepEqual(toggleAttendee({ ids: [1, 2], count: 2 }, 2), { ids: [1], count: 2 });
});

test("a step says it starts at zero, then its share, never rounded up to done", () => {
  assert.equal(stepValue(0, false), "démarre");
  assert.equal(stepValue(0.004, true), "démarrent");
  assert.equal(stepValue(0.425, false), "42\u00a0%");
  assert.equal(stepValue(0.999, false), "99\u00a0%");
});

test("a stage under way at zero is running, a stale one is not", () => {
  const d = processingDiscs(
    [stage("transcribe", "running"), { ...stage("diarize", "succeeded"), stale: true }],
    3600,
  );
  assert.equal(d.textRunning, true);
  assert.equal(d.voicesRunning, false);
  assert.equal(d.text, 0);
});

test("the minutes shown never go up, come down one at a time, stay when unknown", () => {
  assert.equal(shownMinutes(null, 12), 12);
  assert.equal(shownMinutes(7, 9), 7);
  assert.equal(shownMinutes(7, 6), 6);
  assert.equal(shownMinutes(30, 12, 1), 29);
  assert.equal(shownMinutes(30, 12, 0.4), 30);
  assert.equal(shownMinutes(7, null), 7);
});

test("the line slides while it reads 0 %, even a few thousandths in, a stage running", () => {
  assert.equal(lineSlides(0, true), true);
  assert.equal(lineSlides(0.004, true), true);
  assert.equal(lineSlides(0.01, true), false);
  assert.equal(lineSlides(0.004, false), false);
});

test("the processing stays until its new version is read; not when there is none, nor on an error", () => {
  assert.equal(finishingOver("attribute-b", null, null), false);
  assert.equal(finishingOver("attribute-b", "attribute-a", null), false);
  assert.equal(finishingOver("attribute-b", "attribute-b", null), true);
  assert.equal(finishingOver(null, null, null), true);
  assert.equal(finishingOver("attribute-b", null, "illisible"), true);
});

test("one figure for a processing: its slower side, whole while they are joined, never back", () => {
  const at = (text: StageView[], voices: StageView, before: { text: number; voices: number } | null = null) =>
    processingLine([...text, voices, stage("attribute", "pending")], before);
  const text = [stage("transcribe", "succeeded"), stage("align", "succeeded")];
  assert.equal(at(text, stage("diarize", "running", [42, 100])).share, 0.42);
  assert.equal(at(text, stage("diarize", "running", [1, 100]), { text: 1, voices: 0.42 }).share, 0.42);
  assert.equal(at(text, stage("diarize", "pending")).share, 0);
  assert.equal(at(text, stage("diarize", "succeeded")).share, 1);
});

test("a counter turns only the digits that changed, a digit fewer included", () => {
  assert.deepEqual(rollDigits(11, 12), [{ now: "1", was: "1" }, { now: "1", was: "2" }]);
  assert.deepEqual(rollDigits(9, 10), [{ now: "", was: "1" }, { now: "9", was: "0" }]);
  assert.deepEqual(rollDigits(7, 7), [{ now: "7", was: "7" }]);
});

test("a stage with no history of its kind takes the engine's time per hour", () => {
  const rerun = [stage("transcribe", "pending"), stage("align", "pending"), stage("diarize", "succeeded"), stage("attribute", "pending")];
  const slow = processingDiscs(rerun, 3600, null, {}, 0, 12).minutesLeft ?? NaN;
  const fast = processingDiscs(rerun, 3600, null, {}, 0, 6).minutesLeft ?? NaN;
  assert.ok(Math.abs(slow - 2 * fast) < 1e-9, `${slow} ≠ 2 × ${fast}`);
  // A stage that has its own history keeps it, whatever the engine's time.
  const learned = { transcribe: 3, align: 1, attribute: 0 };
  assert.equal(processingDiscs(rerun, 3600, null, learned, 0, 12).minutesLeft, processingDiscs(rerun, 3600, null, learned, 0, 6).minutesLeft);
});

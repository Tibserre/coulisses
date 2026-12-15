/** Where the processing stands (ADR 0058, then ADR 0096: the time in big): « Le texte » (transcription, then alignment) and « Les voix »
 *  (diarisation), run at the same time by the engine; then « Qui a dit quoi »
 *  (attribution), which joins them. Each disc's share comes from what the engine publishes
 *  (progress.json): nothing is made up; a stage with no progress counts as not started. */
import type { StageView } from "./api.ts";
import { formatClock } from "./format.ts";

/** Within « Le texte »: the transcription is most of the work, the alignment the rest. A
 *  share of the disc, not a measured time. */
const TEXT_WEIGHTS: Record<string, number> = { transcribe: 3, align: 1 };

/** A stage under way stops short of full: only its end fills the disc. The engine counts
 *  each phase of a stage from zero (the diarisation has three, four with its pyannote
 *  net); since v1.13.0 it says which one out of how many, each an equal part (no phase
 *  is measured longer than another). Before, a phase done is not the stage done. */
const RUNNING_MAX = 0.9;

function share(stage: StageView | undefined): number {
  if (!stage) return 0;
  // To be redone and not started yet: the service shows the version's run, done but
  // stale; it is still all to do.
  if (stage.stale) return 0;
  if (stage.state === "succeeded") return 1;
  const p = stage.progress;
  if (
    (stage.state === "running" || stage.state === "stalled") &&
    p &&
    p.total > 0
  ) {
    const inPhase = Math.min(1, Math.max(0, p.done / p.total));
    const steps = Math.max(1, p.steps ?? 1);
    const step = Math.min(steps, Math.max(1, p.step ?? 1));
    return Math.min(RUNNING_MAX, (step - 1 + inPhase) / steps);
  }
  return 0;
}

export interface Discs {
  /** 0 to 1. */
  text: number;
  voices: number;
  /** Both done, « Qui a dit quoi » under way. */
  joining: boolean;
  /** A stage gives no news for a while: it may have stopped. */
  stalled: boolean;
  /** Under way, even at zero: « démarre » rather than to come. */
  textRunning: boolean;
  voicesRunning: boolean;
  /** About this many minutes left (spec §7.4): the pace learned on this Mac, leaning
   *  towards what the stage under way shows as it goes; null when the length of the
   *  audio is unknown. */
  minutesLeft: number | null;
}

/** Minutes of work per hour of audio with no history on this Mac: about ten in all
 *  (spec §7.4), the text and the voices side by side, « Qui a dit quoi » a few seconds.
 *  The split of the text (three quarters transcription) is assumed, not measured. */
const DEFAULT_PACE: Record<string, number> = {
  transcribe: 7.5,
  align: 2.5,
  diarize: 10,
  attribute: 0,
};

/** What `DEFAULT_PACE` adds up to; an engine that says its own time scales it. */
const DEFAULT_PER_HOUR = 10;

/** Minutes this stage has left: what the learned pace says, leaning towards what it shows
 *  (time since it started, over the share done) as that share grows (ADR 0096). */
function stageMinutes(
  stage: StageView | undefined,
  hours: number,
  pace: Partial<Record<string, number>>,
  now: number,
  perHour: number,
): number {
  if (!stage) return 0;
  const done = share(stage);
  const learned = hours * (pace[stage.stage] ?? (DEFAULT_PACE[stage.stage] ?? 0) * (perHour / DEFAULT_PER_HOUR)) * (1 - done);
  const started = stage.started_at ? Date.parse(stage.started_at) : NaN;
  const running = !stage.stale && (stage.state === "running" || stage.state === "stalled");
  if (!running || done <= 0 || !Number.isFinite(started)) return learned;
  const observed = ((now - started) / 60000 / done) * (1 - done);
  // The share counts phases as equal parts, not measured times: what it shows weighs
  // little at first (done²), and wins near the end.
  const weight = done * done;
  return weight * observed + (1 - weight) * learned;
}

/** `before`: the shares shown until now, for this session. A disc never goes back: when
 *  the engine starts a new phase from zero, it waits where it was. `pace`: learned on
 *  this Mac, by stage; absent: `perHour`, the engine's time per hour as Settings show it (learned
 *  from its first processings, else its own order of magnitude; ADR 0100). */
export function processingDiscs(
  stages: StageView[],
  durationS: number | null,
  before: Pick<Discs, "text" | "voices"> | null = null,
  pace: Partial<Record<string, number>> = {},
  now: number = Date.now(),
  perHour: number = DEFAULT_PER_HOUR,
): Discs {
  const by = new Map(stages.map((s) => [s.stage, s]));
  const parts = Object.entries(TEXT_WEIGHTS).filter(([name]) => by.has(name));
  const weight = parts.reduce((sum, [, w]) => sum + w, 0);
  const text = Math.max(
    before?.text ?? 0,
    weight
      ? parts.reduce((sum, [name, w]) => sum + w * share(by.get(name)), 0) /
          weight
      : 0,
  );
  const voices = Math.max(before?.voices ?? 0, share(by.get("diarize")));
  const hours = (durationS ?? 0) / 3600;
  const minutes = (name: string) => stageMinutes(by.get(name), hours, pace, now, perHour);
  // The two run side by side: what is left is what the slower one has left, then the join.
  const left =
    Math.max(minutes("transcribe") + minutes("align"), minutes("diarize")) +
    minutes("attribute");
  const runs = (name: string) => {
    const s = by.get(name);
    return !!s && !s.stale && (s.state === "running" || s.state === "stalled");
  };
  return {
    text,
    voices,
    joining: text >= 1 && voices >= 1,
    stalled: stages.some((s) => s.state === "stalled"),
    textRunning: Object.keys(TEXT_WEIGHTS).some(runs),
    voicesRunning: runs("diarize"),
    minutesLeft: hours > 0 ? Math.max(1, Math.round(left)) : null,
  };
}

/** The processing as one share, 0 to 1: the slower of the two sides, whole once « Qui a dit
 *  quoi » joins them. The line of the session's page and the figure of the column. */
export function processingLine(
  stages: StageView[],
  before: Pick<Discs, "text" | "voices"> | null = null,
): { share: number; discs: Discs } {
  const discs = processingDiscs(stages, null, before);
  return { share: lineOf(discs), discs };
}

export const lineOf = (discs: Discs): number => (discs.joining ? 1 : Math.min(discs.text, discs.voices));

/** The minutes shown never go up when the estimate wavers, and come down at most one a
 *  second when it drops (`seconds`: since the last change shown): it slides there, never
 *  jumps (ADR 0096). */
export function shownMinutes(
  was: number | null,
  now: number | null,
  seconds = Infinity,
): number | null {
  if (now === null || was === null) return now ?? was;
  return now >= was ? was : seconds >= 1 ? Math.max(now, was - 1) : was;
}

/** The digits of two numbers, paired from the right: what each place shows now and showed
 *  before ("" where a number has no digit). Only a place that changed turns. */
export function rollDigits(now: number, was: number): { now: string; was: string }[] {
  const a = String(now), b = String(was);
  const n = Math.max(a.length, b.length);
  return Array.from({ length: n }, (_, i) => ({
    now: a[a.length - n + i] ?? "",
    was: b[b.length - n + i] ?? "",
  }));
}

/** The line slides instead of filling while it reads 0 %, a stage running: the same rule
 *  as « démarre ». A few thousandths drawn as a width would be an empty line that does not
 *  move (ADR 0096). */
export function lineSlides(line: number, running: boolean): boolean {
  return running && Math.floor(line * 100) === 0;
}

/** Just processed here, the processing screen stays until its review is read (ADR 0096,
 *  « La fin »); it goes as soon as there is none to read, or it could not be read (said). */
export function finishingOver(
  version: string | null,
  read: string | null,
  readError: string | null,
): boolean {
  return version === null || readError !== null || read === version;
}

/** What a step says after its name: « démarre » at zero, then its share in whole percent. */
export function stepValue(share: number, plural: boolean): string {
  const percent = Math.floor(share * 100);
  return percent === 0 ? (plural ? "démarrent" : "démarre") : `${percent}\u00a0%`;
}

/** Whole seconds until a time the service measured (ISO), never below zero. */
export function secondsLeft(at: string, now: number): number {
  const target = Date.parse(at);
  return Number.isFinite(target) ? Math.max(0, Math.ceil((target - now) / 1000)) : 0;
}

/** What is left of the wait for the people present (ADR 0069), said plainly. */
export function waitLeft(seconds: number): string {
  return seconds > 0
    ? `Démarre seul dans ${formatClock(seconds)}`
    : "Le traitement démarre.";
}

/** The people present from how many there were and those named (ADR 0069): the named ones
 *  count, the rest are unnamed; naming more than the count raises it. */
export function attendeesOf(
  count: number,
  ids: number[],
): { ids: number[]; count: number; unnamed: number | null } {
  const total = Math.max(count, ids.length, 0);
  const unnamed = total - ids.length;
  return { ids, count: total, unnamed: unnamed > 0 ? unnamed : null };
}

type Present = { ids: number[]; count: number };

/** One fewer (D5a): an unnamed one first; when all have a name, the last one checked. */
export function fewerAttendees(was: Present): Present {
  if (was.count === 0) return was;
  return was.count > was.ids.length
    ? { ...was, count: was.count - 1 }
    : { ids: was.ids.slice(0, -1), count: was.count - 1 };
}

/** Checked or unchecked: unchecked leaves an unnamed place; checked when every place has a
 *  name, the number goes up (`attendeesOf`). */
export function toggleAttendee(was: Present, id: number): Present {
  return was.ids.includes(id)
    ? { ids: was.ids.filter((x) => x !== id), count: was.count }
    : { ids: [...was.ids, id], count: was.count };
}

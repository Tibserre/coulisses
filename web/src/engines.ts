import { useEffect, useState } from "react";
import type { Engine, MissingPiece, ModelsView, Session } from "./api.ts";

/** One or two engines (ADR 0100). Their names, times, sizes and strengths are the
 *  service's: nothing here names one (P6). */

/** « 6 min »: its order of magnitude for one hour recorded. */
export function hourTime(engine: Engine): string {
  return `${Math.max(1, Math.round(engine.minutes_per_audio_hour))} min`;
}

/** Nothing of its own: the other engine brings all of it. */
export function included(engine: Engine, engines: Engine[]): boolean {
  return engines.length > 1 && engine.own_bytes === 0;
}

/** Those on this Mac, one to update included. */
export function installedEngines(engines: Engine[]): Engine[] {
  return engines.filter((e) => e.state !== "to_install");
}

/** The engine that processes a session: its own, else the default one. */
export function engineOf(engines: Engine[], session: Pick<Session, "profile">): Engine | undefined {
  return engines.find((e) => (session.profile ? e.profile === session.profile : e.default));
}

/** The engines to choose from: those on this Mac, and `current` even when it is not, so one
 *  can always leave it; null when that makes no choice. */
export function engineChoice(engines: Engine[], current: Engine | undefined): Engine[] | null {
  const choice = engines.filter((e) => e.state !== "to_install" || e === current);
  return current && choice.length > 1 ? choice : null;
}

/** The models' view as it would be with this engine as the default: what it lacks. */
export function viewFor(view: ModelsView, missing: MissingPiece[]): ModelsView {
  return { ...view, readiness: { ...view.readiness, missing, ready: missing.length === 0 } };
}

/** What `other` does less well than `engine`, the widest gap first; null when none is said. */
export function weaker(engine: Engine, other: Engine): string | null {
  const gaps = (engine.strengths ?? [])
    .map((s) => ({
      label: s.label,
      gap: s.score - (other.strengths?.find((o) => o.label === s.label)?.score ?? s.score),
    }))
    .filter((g) => g.gap > 0)
    .sort((a, b) => b.gap - a.gap);
  return gaps[0]?.label ?? null;
}

export const lower = (text: string) => text.toLocaleLowerCase("fr");

/** The engines to update (ADR 0100): all in one update, since they share pieces. */
export function enginesToUpdate(engines: Engine[]): Engine[] {
  return engines.filter((e) => e.state === "update");
}

/** « moteur précis », or « moteur » when that names them all. */
export function engineName(some: Engine[], engines: Engine[]): string {
  return some.length === 1 && engines.length > 1 ? `moteur ${lower(some[0].label)}` : "moteur";
}

/** Whether this session waits for its engine's update: its engine no longer processes, and
 *  it is in its two minutes after an import, or waits for a piece the update brings. Not one
 *  that only lacks its language. */
export function waitsForUpdate(
  engines: Engine[],
  session: Pick<Session, "profile" | "job_state" | "processing_starts_at" | "processing_waits_for">,
): boolean {
  const engine = engineOf(engines, session);
  if (engine?.state !== "update" || engine.ready || session.job_state !== "queued") return false;
  const wait = session.processing_waits_for;
  if (!wait) return session.processing_starts_at !== null;
  const lacking = [
    ...wait.missing_models,
    ...wait.altered_models,
    ...wait.missing_environments.map((e) => e.name),
  ];
  return engine.missing.some((p) => lacking.includes(p.model ?? p.environment ?? ""));
}

/** When the card was put aside, and how many sessions waited then. */
export interface CardAside {
  day: string;
  waiting: number;
}

/** The card comes back the next day, or as soon as one more session waits. */
export function engineCardDue(aside: CardAside | null, day: string, waiting: number): boolean {
  return aside === null || aside.day !== day || waiting > aside.waiting;
}

const CARD_KEY = "coulisses.moteur-ecarte";

function readAside(): CardAside | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(CARD_KEY) ?? "null") as Partial<CardAside> | null;
    return typeof kept?.day === "string" && typeof kept.waiting === "number"
      ? { day: kept.day, waiting: kept.waiting }
      : null;
  } catch {
    return null;
  }
}

/** The card of an engine to update; `waiting` null while the sessions or the engines are
 *  not read. `due` is read again with each reading of the sessions. */
export function useEngineCard(waiting: number | null): { due: boolean; setAside: () => void } {
  const [aside, setAside] = useState(readAside);
  const day = new Date().toLocaleDateString("fr-CA");
  const keep = (next: CardAside) => {
    try {
      window.localStorage.setItem(CARD_KEY, JSON.stringify(next));
    } catch {
      // Storage blocked: for this page only.
    }
    setAside(next);
  };
  // Fewer wait: the next one to wait brings the card back.
  useEffect(() => {
    if (aside && waiting !== null && waiting < aside.waiting) keep({ ...aside, waiting });
  });
  return {
    due: waiting !== null && engineCardDue(aside, day, waiting),
    setAside: () => keep({ day, waiting: waiting ?? 0 }),
  };
}

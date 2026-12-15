import { useCallback, useEffect, useRef, useState } from "react";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { Check, PenLine, Star, TriangleAlert } from "lucide-react";
import { api, type Preview, type Rerun, type SessionDetail } from "../api.ts";
import { formatClock } from "../format.ts";
import { outlineRows } from "../outline.ts";
import { lineOf, lineSlides, processingDiscs, rollDigits, shownMinutes, stepValue } from "../processing.ts";
import { engineOf } from "../engines.ts";
import { useEngines } from "./Engines.tsx";
import { RERUN_DOING } from "../versions.ts";
import { KIND_LABEL } from "../transcript.ts";

/** What the stop of a recording said about its tracks (the computer's sound stayed
 *  silent, a second microphone's file unreadable…): a line, not a banner, there from the
 *  page's first display, never dismissed, so that nothing moves under it (P8). */
export function StopNote({ problem }: { problem: string }) {
  return (
    <p className="cl-stopnote" role="status">
      <TriangleAlert size={16} strokeWidth={1.75} aria-hidden />
      <span>{problem}</span>
    </p>
  );
}

/** A number that turns like a counter when it changes: each digit that changed rolls, the
 *  old one going down and the new one coming from above: the minutes only count down. */
function Rolling({ value }: { value: number }) {
  const [shown, setShown] = useState({ now: value, was: value, turn: 0 });
  if (shown.now !== value) setShown({ now: value, was: shown.now, turn: shown.turn + 1 });
  const settle = () => setShown((s) => (s.was === s.now ? s : { ...s, was: s.now }));
  return (
    <span className="cl-roll">
      <span className="cl-sr-only">{value}</span>
      {rollDigits(shown.now, shown.was).map((d, i, all) =>
        d.now === d.was ? (
          <span key={all.length - i} aria-hidden>
            {d.now}
          </span>
        ) : (
          <span
            key={`${all.length - i}-${shown.turn}`}
            className="cl-roll__digit"
            aria-hidden
            onAnimationEnd={(e) => e.target === e.currentTarget.lastElementChild && settle()}
          >
            <span>{d.was}</span>
            <span>{d.now}</span>
          </span>
        ),
      )}
    </span>
  );
}

/** The seconds since a time the service measured, read again each second. */
function useSince(at: string | null | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!at) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [at]);
  const start = at ? Date.parse(at) : NaN;
  return Number.isFinite(start) ? Math.max(0, (now - start) / 1000) : null;
}

type StepState = "todo" | "run" | "done";

/** Under this share, the line is too short for its sheen to be seen passing. */
const SHEEN_FROM = 0.15;

/** One of the three steps: its mark (to come, under way, done), its name, its share. The
 *  marks are stacked so that a step finishing crosses from one to the other (ADR 0096). */
const STEP_SAID: Record<StepState, string> = { todo: "à venir", run: "en cours", done: "fait" };

function Step({ name, state, value }: { name: string; state: StepState; value?: string }) {
  return (
    <span className="cl-time__step" data-state={state}>
      <span className="cl-time__mark" aria-hidden>
        <i data-todo />
        <i data-run />
        <i data-done>
          <Check size={12} strokeWidth={3} />
        </i>
      </span>
      <span className="cl-time__name">{name}</span>
      <span className="cl-sr-only">
        {" "}
        {state === "run" && value !== undefined ? value : STEP_SAID[state]}
      </span>
      {value !== undefined && (
        <span className="cl-time__value" aria-hidden>
          <span>{value}</span>
        </span>
      )}
    </span>
  );
}

/** The processing, first or rerun (ADR 0096, replaces the discs of ADR 0058 and 0066): the time left in big from
 *  the first second, since when it runs, one line (the slower of the text and the voices),
 *  the three steps, and the stop. Nothing goes back: neither the line, nor a share, nor the
 *  minutes shown. */
function ProcessingTime({
  detail,
  rerun = null,
  stopProblem = null,
  onStop,
}: {
  detail: SessionDetail;
  /** A rerun (ADR 0066): above the version shown, which stays; the part kept is done. */
  rerun?: Rerun | null;
  stopProblem?: string | null;
  onStop: () => void;
}) {
  const shown = useRef<{
    text: number;
    voices: number;
    minutes: number | null;
    /** When the minutes shown last changed. */
    at: number;
  } | null>(null);
  const [unread, setUnread] = useState(false);
  const { engines } = useEngines(useCallback(() => setUnread(true), []));
  // Nothing learned yet and the engine's own time on its way: no minutes to slide from.
  // Unread: about ten minutes per hour, as before.
  const timing =
    engines === null && !unread && detail.stages.some((s) => detail.pace?.[s.stage as keyof typeof detail.pace] === undefined);
  const discs = processingDiscs(
    detail.stages,
    detail.source?.duration_s ?? null,
    shown.current,
    detail.pace,
    undefined,
    engineOf(engines ?? [], detail.session)?.minutes_per_audio_hour,
  );
  const was = shown.current?.minutes ?? null;
  const minutes = timing
    ? null
    : shownMinutes(
        was,
        discs.minutesLeft,
        shown.current ? (Date.now() - shown.current.at) / 1000 : Infinity,
      );
  // Said once where the minutes are heading, not at each step of their slide.
  const target =
    was === null || discs.minutesLeft === null ? minutes : Math.min(was, discs.minutesLeft);
  useEffect(() => {
    const at = minutes !== shown.current?.minutes ? Date.now() : (shown.current?.at ?? Date.now());
    shown.current = { text: discs.text, voices: discs.voices, minutes, at };
  });
  const since = useSince(detail.session.processing_started_at);
  const queued = detail.session.job_state === "queued";
  const line = lineOf(discs);
  const sliding = lineSlides(line, discs.textRunning || discs.voicesRunning);
  const step = (share: number, running: boolean): StepState =>
    share >= 1 ? "done" : running || share > 0 ? "run" : "todo";
  const say = queued
      ? "En file : un autre traitement passe d'abord."
      : discs.stalled
        ? `Une étape ne donne plus de nouvelles depuis un moment : elle s'est peut-être arrêtée. Le détail des étapes est ${rerun ? "dans « ⋯ › Versions… »" : "ci-dessous"}.`
        : since !== null
          ? `Traitement commencé il y a ${formatClock(since)} · ${rerun ? "la version affichée reste en place, vos corrections seront reportées" : "vous pouvez fermer Coulisses"}`
          : rerun
            ? "La version affichée reste en place, vos corrections seront reportées."
            : "Vous pouvez fermer Coulisses.";
  const textStep = step(discs.text, discs.textRunning);
  const voicesStep = step(discs.voices, discs.voicesRunning);
  // Said again only when the minutes or a step change, never each second of the clock.
  const heard = [
    discs.joining
      ? "Il reste quelques secondes."
      : target !== null
        ? `Il reste environ ${target} min.`
        : "",
    `Le texte : ${STEP_SAID[textStep]}. Les voix : ${STEP_SAID[voicesStep]}.`,
    discs.joining ? "Qui a dit quoi : en cours." : "",
  ].join(" ");
  return (
    <div className="cl-time" data-stalled={discs.stalled || undefined}>
      <span className="cl-sr-only" role="status">
        {heard}
      </span>
      {(minutes !== null || timing) && (
        <div
          className="cl-time__big"
          data-words={discs.joining || undefined}
          data-timing={timing || undefined}
        >
          <div className="cl-time__layer" data-minutes aria-hidden={discs.joining}>
            <span className="cl-time__label">Il reste environ</span>
            <span className="cl-time__number">
              {minutes !== null && <Rolling value={minutes} />} min
            </span>
          </div>
          <div className="cl-time__layer" data-words aria-hidden={!discs.joining}>
            <span className="cl-time__label">Il reste</span>
            <span className="cl-time__number">quelques secondes</span>
          </div>
        </div>
      )}
      <span className="cl-time__say">{say}</span>
      <div
        className="cl-time__bar"
        data-sliding={sliding || undefined}
        data-sheen={(!sliding && line >= SHEEN_FROM) || undefined}
      >
        <i style={sliding ? undefined : { width: `${line * 100}%` }} />
      </div>
      <div className="cl-time__steps">
        <Step
          name={rerun === "diarize" ? "Le texte · gardé" : "Le texte"}
          state={textStep}
          value={stepValue(discs.text, false)}
        />
        <Step
          name={rerun === "transcribe" ? "Les voix · gardées" : "Les voix"}
          state={voicesStep}
          value={stepValue(discs.voices, true)}
        />
        <Step name="Qui a dit quoi" state={discs.joining ? "run" : "todo"} />
      </div>
      <div className="cl-time__stop">
        <Button label="Arrêter le traitement" variant="ghost" onClick={onStop} />
      </div>
      {stopProblem && <StopNote problem={stopProblem} />}
    </div>
  );
}

/** The same page before anything can start (ADR 0100): what it waits for in place of the
 *  time, the three steps to come, one way out. */
function UpdateWait({ onUpdate }: { onUpdate: () => void }) {
  return (
    <div className="cl-time" data-waiting>
      <div className="cl-time__big" data-words role="status">
        <div className="cl-time__layer" data-words>
          <span className="cl-time__label">Cette séance attend</span>{" "}
          <span className="cl-time__number">la mise à jour du moteur</span>
        </div>
      </div>
      <div className="cl-time__steps">
        <Step name="Le texte" state="todo" />
        <Step name="Les voix" state="todo" />
        <Step name="Qui a dit quoi" state="todo" />
      </div>
      <div className="cl-time__update">
        <Button label="Mettre à jour le moteur" variant="primary" onClick={onUpdate} />
      </div>
    </div>
  );
}

/** A rerun under way (ADR 0066, 0096): the time in big, above the version shown, which
 *  stays until the new one is complete. */
export function RerunRunning({
  detail,
  rerun,
  onStop,
}: {
  detail: SessionDetail;
  rerun: Rerun;
  onStop: () => void;
}) {
  return (
    <section className="cl-rerunning" aria-label={RERUN_DOING[rerun]}>
      <ProcessingTime detail={detail} rerun={rerun} onStop={onStop} />
    </section>
  );
}

/** While the session is processed (ADR 0058): two discs, « Le texte » and « Les voix »,
 *  which the engine makes at the same time, then « Qui a dit quoi »; below, the text once
 *  transcribed, grey, with what was marked during the recording at its time. The names
 *  come with « who said what », then the review opens. Read again every few seconds;
 *  nothing is kept: the review reads the engine's runs. */
export function ProcessingOutline({
  detail,
  stopProblem = null,
  onStop,
  onUpdateEngine,
}: {
  detail: SessionDetail;
  stopProblem?: string | null;
  onStop: () => void;
  /** It waits for its engine's update: opens its window. */
  onUpdateEngine?: () => void;
}) {
  const [outline, setOutline] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = detail.session.id;
  const done = detail.stages.filter((s) => s.state === "succeeded").length;
  useEffect(() => {
    let gone = false;
    const read = () =>
      api.preview(id).then(
        (next) => {
          if (!gone) {
            setOutline(next);
            setError(null);
          }
        },
        (e: Error) => !gone && setError(e.message),
      );
    void read();
    const timer = window.setInterval(() => void read(), 4000);
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, [id, done]);

  const lines = outline?.lines ?? [];
  const marks = [
    ...(outline?.markers ?? []).map((m) => ({
      key: `m${m.id}`,
      at: m.at_s,
      kind: m.kind,
      text: m.kind === "key_moment" ? "Moment clé" : KIND_LABEL[m.kind],
    })),
    ...(outline?.notes ?? []).map((n) => ({
      key: `n${n.id}`,
      at: n.at_s,
      kind: "note",
      text: n.text,
    })),
  ];
  const rows = outlineRows(
    lines.map((l, i) => ({
      key: `l${i}`,
      at: l.start,
      kind: "line",
      text: l.text,
    })),
    marks,
  );

  return (
    <section
      className="cl-outline"
      aria-label="La séance en cours de traitement"
    >
      {onUpdateEngine ? (
        <UpdateWait onUpdate={onUpdateEngine} />
      ) : (
        <ProcessingTime detail={detail} stopProblem={stopProblem} onStop={onStop} />
      )}
      {error && (
        <Text type="supporting">L'aperçu n'a pas pu être lu : {error}</Text>
      )}
      <ol className="cl-outline__lines">
        {rows.map((r) => (
          <li key={r.key} className="cl-outline__line" data-kind={r.kind}>
            <span className="cl-rec__at">
              {r.at === null ? "" : formatClock(r.at)}
            </span>
            {r.kind !== "line" && (
              <span className="cl-outline__icon">
                {r.kind === "note" && <PenLine size={14} strokeWidth={1.75} aria-hidden />}
                {r.kind === "key_moment" && <Star size={14} strokeWidth={1.75} aria-hidden />}
              </span>
            )}
            <span className="cl-outline__text">{r.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

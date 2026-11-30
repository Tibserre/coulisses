import { useEffect, useRef, useState } from "react";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { Check, FileText, PenLine, Star, TriangleAlert, Users } from "lucide-react";
import { api, type Preview, type Rerun, type SessionDetail } from "../api.ts";
import { formatClock } from "../format.ts";
import { outlineRows } from "../outline.ts";
import { processingDiscs, shownMinutes, stepValue } from "../processing.ts";
import { RERUN_DOING } from "../versions.ts";
import { KIND_LABEL } from "../transcript.ts";

/** A big disc whose ring fills as the engine says (400 ms to each new share): the disc
 *  never moves, only its ring (animation of the processing, art direction). */
function Disc({
  share,
  icon,
  label,
}: {
  share: number;
  icon: React.ReactNode;
  label: string;
}) {
  const r = 34;
  const length = 2 * Math.PI * r;
  return (
    <div className="cl-disc">
      <span className="cl-disc__face">
        <svg
          className="cl-disc__track"
          width="72"
          height="72"
          viewBox="0 0 72 72"
          aria-hidden
        >
          <circle cx="36" cy="36" r={r} className="cl-disc__ground" />
          <circle
            cx="36"
            cy="36"
            r={r}
            className="cl-disc__ring"
            strokeDasharray={length}
            strokeDashoffset={length * (1 - share)}
          />
        </svg>
        {icon}
      </span>
      <Text type="supporting">{label}</Text>
    </div>
  );
}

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

/** The two discs and the sentence under them, read from the engine's stages: for the
 *  first processing, and for a rerun above the text shown (ADR 0066). A disc never goes
 *  back. In a rerun, the part kept is said so, full. */
function ProcessingDiscs({
  detail,
  rerun = null,
  stopProblem = null,
}: {
  detail: SessionDetail;
  rerun?: Rerun | null;
  /** What the stop of the recording said (the computer's sound stayed silent…): under
   *  the discs, there from the page's first display, so that nothing moves (P8). */
  stopProblem?: string | null;
}) {
  // What the discs showed last, so that they never go back (the page is remounted for
  // another session).
  const shown = useRef<{ text: number; voices: number } | null>(null);
  const discs = processingDiscs(
    detail.stages,
    detail.source?.duration_s ?? null,
    shown.current,
  );
  useEffect(() => {
    shown.current = { text: discs.text, voices: discs.voices };
  });
  const queued = detail.session.job_state === "queued";
  const left =
    discs.minutesLeft !== null ? `environ ${discs.minutesLeft} min · ` : "";
  return (
    <div className="cl-outline__discs" role="status">
      <div className="cl-outline__pair">
        <Disc
          share={discs.text}
          label={rerun === "diarize" ? "Le texte · gardé" : "Le texte"}
          icon={<FileText size={30} strokeWidth={1.5} aria-hidden />}
        />
        <Disc
          share={discs.voices}
          label={
            rerun === "transcribe"
              ? "Les voix · gardées"
              : discs.voices >= 1 && !discs.joining
                ? "Les voix · prêtes"
                : "Les voix"
          }
          icon={<Users size={30} strokeWidth={1.5} aria-hidden />}
        />
      </div>
      <Text type="supporting">
        {detail.session.processing_starts_at
          ? "Il attend les présents, juste au-dessus."
          : queued
            ? "En file : un autre traitement passe d'abord."
            : discs.stalled
              ? `Une étape ne donne plus de nouvelles depuis un moment : elle s'est peut-être arrêtée. Le détail des étapes est ${rerun ? "dans « ⋯ › Versions… »" : "ci-dessous"}.`
              : discs.joining
                ? "Qui a dit quoi · quelques secondes"
                : rerun
                  ? `${left}la version affichée reste en place, vos corrections seront reportées`
                  : `${left}vous pouvez fermer Coulisses`}
      </Text>
      {stopProblem && <StopNote problem={stopProblem} />}
    </div>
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

/** The first processing (ADR 0096, replaces the discs of ADR 0058): the time left in big from
 *  the first second, since when it runs, one line (the slower of the text and the voices),
 *  the three steps, and the stop. Nothing goes back: neither the line, nor a share, nor the
 *  minutes shown. */
function ProcessingTime({
  detail,
  stopProblem,
  onStop,
}: {
  detail: SessionDetail;
  stopProblem: string | null;
  onStop: () => void;
}) {
  const shown = useRef<{ text: number; voices: number; minutes: number | null } | null>(null);
  const discs = processingDiscs(
    detail.stages,
    detail.source?.duration_s ?? null,
    shown.current,
  );
  const minutes = shownMinutes(shown.current?.minutes ?? null, discs.minutesLeft);
  useEffect(() => {
    shown.current = { text: discs.text, voices: discs.voices, minutes };
  });
  const since = useSince(detail.session.processing_started_at);
  const queued = detail.session.job_state === "queued";
  const line = discs.joining ? 1 : Math.min(discs.text, discs.voices);
  const sliding = line === 0 && (discs.textRunning || discs.voicesRunning);
  const step = (share: number, running: boolean): StepState =>
    share >= 1 ? "done" : running || share > 0 ? "run" : "todo";
  const say = detail.session.processing_starts_at
    ? "Il attend les présents, juste au-dessus."
    : queued
      ? "En file : un autre traitement passe d'abord."
      : discs.stalled
        ? "Une étape ne donne plus de nouvelles depuis un moment : elle s'est peut-être arrêtée. Le détail des étapes est ci-dessous."
        : since !== null
          ? `Traitement commencé il y a ${formatClock(since)} · vous pouvez fermer Coulisses`
          : "Vous pouvez fermer Coulisses.";
  const textStep = step(discs.text, discs.textRunning);
  const voicesStep = step(discs.voices, discs.voicesRunning);
  // Said again only when the minutes or a step change, never each second of the clock.
  const heard = [
    discs.joining
      ? "Il reste quelques secondes."
      : minutes !== null
        ? `Il reste environ ${minutes} min.`
        : "",
    `Le texte : ${STEP_SAID[textStep]}. Les voix : ${STEP_SAID[voicesStep]}.`,
    discs.joining ? "Qui a dit quoi : en cours." : "",
  ].join(" ");
  return (
    <div className="cl-time" data-stalled={discs.stalled || undefined}>
      <span className="cl-sr-only" role="status">
        {heard}
      </span>
      {minutes !== null && (
        <div className="cl-time__big" data-words={discs.joining || undefined}>
          <div className="cl-time__layer" data-minutes aria-hidden={discs.joining}>
            <span className="cl-time__label">Il reste environ</span>
            <span className="cl-time__number" key={minutes}>
              {minutes} min
            </span>
          </div>
          <div className="cl-time__layer" data-words aria-hidden={!discs.joining}>
            <span className="cl-time__label">Il reste</span>
            <span className="cl-time__number">quelques secondes</span>
          </div>
        </div>
      )}
      <span className="cl-time__say">{say}</span>
      <div className="cl-time__bar" data-sliding={sliding || undefined}>
        <i style={sliding ? undefined : { width: `${line * 100}%` }} />
      </div>
      <div className="cl-time__steps">
        <Step name="Le texte" state={textStep} value={stepValue(discs.text, false)} />
        <Step name="Les voix" state={voicesStep} value={stepValue(discs.voices, true)} />
        <Step name="Qui a dit quoi" state={discs.joining ? "run" : "todo"} />
      </div>
      <div className="cl-time__stop">
        <Button label="Arrêter le traitement" variant="ghost" onClick={onStop} />
      </div>
      {stopProblem && <StopNote problem={stopProblem} />}
    </div>
  );
}

/** A rerun under way (ADR 0066): the discs of the processing, above the version shown,
 *  which stays until the new one is complete. */
export function RerunRunning({
  detail,
  rerun,
}: {
  detail: SessionDetail;
  rerun: Rerun;
}) {
  return (
    <section className="cl-rerunning" aria-label={RERUN_DOING[rerun]}>
      <ProcessingDiscs detail={detail} rerun={rerun} />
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
}: {
  detail: SessionDetail;
  stopProblem?: string | null;
  onStop: () => void;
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
      <ProcessingTime detail={detail} stopProblem={stopProblem} onStop={onStop} />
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

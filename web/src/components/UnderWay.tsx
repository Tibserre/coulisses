import { useEffect, useRef, useState } from "react";
import { Clock, TriangleAlert } from "lucide-react";
import { api, type RecordingState, type Session } from "../api.ts";
import { formatClock } from "../format.ts";
import { sessionHref, sessionName, sessionsUnderWay, type UnderWayKind } from "../library.ts";
import { processingLine, type Discs } from "../processing.ts";

const SAID: Record<UnderWayKind, string> = {
  recording: "En cours d'enregistrement",
  processing: "En traitement",
  waiting: "Traitement en attente",
  failed: "Traitement en échec",
};

/** « En cours », pinned under the head of the column (ADR 0106, planche Colonne3EnCours):
 *  what records, is processed, waits or failed in the space shown; nothing when nothing
 *  does. The percentage is the line of the session's page, from what the engine says. */
export function UnderWay({
  sessions,
  recording,
  currentId,
}: {
  /** Every session of the space, those of its archived projects too. */
  sessions: Session[];
  recording: RecordingState | null;
  currentId: string | null;
}) {
  // The shares shown until now, by processing: as on the page, they never go back.
  const shown = useRef(new Map<string, Pick<Discs, "text" | "voices">>());
  const rows = sessionsUnderWay(sessions, recording?.session_id ?? null).map((row) => {
    const { session: s } = row;
    const run = `${s.id} ${s.processing_started_at}`;
    const line =
      row.kind === "processing" && s.processing_stages
        ? processingLine(s.processing_stages, shown.current.get(run) ?? null)
        : null;
    return { ...row, run, line };
  });
  useEffect(() => {
    shown.current = new Map(rows.flatMap((r) => (r.line ? [[r.run, r.line.discs]] : [])));
  });
  if (rows.length === 0) return null;
  return (
    <section className="cl-live" aria-label="En cours">
      <h2 className="cl-live__title">En cours</h2>
      <ul>
        {rows.map(({ session, kind, line }) => {
          // Any of its tracks: the main microphone, one added, the computer's sound.
          const problem =
            kind === "recording" && recording
              ? [recording, ...recording.extra, recording.system].find((t) => t?.error)?.error
              : null;
          const said =
            problem ||
            (kind === "recording" && recording?.state === "paused"
              ? "Enregistrement en pause"
              : line?.discs.stalled
                ? "Une étape ne donne plus de nouvelles depuis un moment"
                : SAID[kind]);
          return (
            <li key={session.id}>
              <a
                className="cl-live__row"
                href={kind === "recording" ? "#/enregistrement" : sessionHref(session.id)}
                aria-current={session.id === currentId ? "page" : undefined}
                title={said}
              >
                <span className="cl-live__mark" role="img" aria-label={said}>
                  {problem || kind === "failed" ? (
                    <TriangleAlert size={14} strokeWidth={2} />
                  ) : kind === "recording" ? (
                    <span className="cl-live__rec" data-paused={recording?.state === "paused" || undefined} />
                  ) : kind === "processing" ? (
                    <Ring share={line?.share ?? 0} />
                  ) : (
                    <Clock size={14} strokeWidth={2} />
                  )}
                </span>
                <span className="cl-tree__label">{sessionName(session)}</span>
                <span className="cl-live__value">
                  {kind === "recording" && recording ? (
                    <Elapsed recording={recording} />
                  ) : kind === "processing" ? (
                    // Taken from the queue, its stages not read yet: no figure made up.
                    line ? `${Math.floor(line.share * 100)} %` : "Démarre"
                  ) : kind === "waiting" ? (
                    "En attente"
                  ) : (
                    "Échec"
                  )}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Ring({ share }: { share: number }) {
  return (
    <svg className="cl-live__ring" width={14} height={14} viewBox="0 0 24 24" fill="none" strokeWidth={2.5} aria-hidden>
      <circle cx={12} cy={12} r={9} />
      {share > 0 && <circle cx={12} cy={12} r={9} pathLength={100} strokeDasharray={`${share * 100} 100`} />}
    </svg>
  );
}

/** The recorded time, read from the service each second: never run ahead by this page's
 *  clock, so it stands still when nothing is written any more. */
function Elapsed({ recording }: { recording: RecordingState }) {
  const [read, setRead] = useState(recording.elapsed_s);
  const { session_id: id, state } = recording;
  useEffect(() => {
    if (state === "paused") return;
    let live = true;
    const timer = window.setInterval(() => {
      api.recording().then(
        (r) => live && r?.session_id === id && setRead(r.elapsed_s),
        // The last time read stays; the app says by itself that the service is silent.
        (e: unknown) => console.error("Recorded time unreadable", e),
      );
    }, 1000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [id, state]);
  return <>{formatClock(Math.max(read, recording.elapsed_s))}</>;
}

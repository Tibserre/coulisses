import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import type { Person, Session } from "../api.ts";
import { plural } from "../format.ts";
import { secondsLeft, waitLeft } from "../processing.ts";
import { AttendeesSheet, Counter, Faces, useAttendees, whoSaid } from "./AttendeesSheet.tsx";

/** « Qui était là ? », the page of an import that waits for its people present (ADR 0069),
 *  drawn as the recording: how many, in big, with − and +; the places, which open the same
 *  sheet to name them; its language and engine; then the launch. They become the minimum of
 *  voices (P3). Each change is saved at once, so the processing that starts by itself when
 *  the wait is over takes them too. */
export function AttendeesAsk({
  session,
  people,
  spaceName,
  startsAt,
  onChanged,
  onPeopleChanged,
  onLaunch,
  children,
}: {
  session: Session;
  /** Everyone of the space, archived ones too. */
  people: Person[];
  spaceName: string;
  /** When the processing starts by itself (ISO time), measured by the service. */
  startsAt: string;
  onChanged: (session: Session) => void;
  onPeopleChanged: () => Promise<void>;
  onLaunch: () => Promise<void>;
  /** Its language and engine, when there is a choice (ADR 0072, 0100). */
  children?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const attendees = useAttendees(
    session,
    (next) => {
      setError(null);
      onChanged(next);
    },
    setError,
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!attendees) return null;
  const left = waitLeft(secondsLeft(startsAt, now));
  const shown = people.filter((p) => !p.archived || session.attendee_ids.includes(p.id));
  /** Never launched with other people than those shown: a refused save stops here, said. */
  const launch = async (save: () => Promise<boolean>) => {
    if (!(await save())) return;
    try {
      await onLaunch();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="cl-asking" aria-labelledby="cl-asking-title">
      <Heading level={2} id="cl-asking-title">
        Qui était là ?
      </Heading>
      <div className="cl-rec__who">
        <Counter attendees={attendees} size="lg" />
        <Tooltip
          content={
            <span className="cl-rec__tip">
              Dire qui était là
              <small>{whoSaid(attendees, shown)}</small>
            </span>
          }
          placement="below"
        >
          <button
            type="button"
            className="cl-pile cl-rec__faces"
            aria-label={`Dire qui était là : ${whoSaid(attendees, shown)}`}
            onClick={() => setSheet(true)}
          >
            <Faces attendees={attendees} people={shown} max={6} />
          </button>
        </Tooltip>
      </div>
      <div className="cl-rec__context cl-asking__chips">{children}</div>
      <div className="cl-asking__actions">
        <Button
          label={
            attendees.count
              ? `Lancer avec ${plural(attendees.count, "présent", "présents")}`
              : "Lancer le traitement"
          }
          variant="primary"
          size="lg"
          clickAction={() => launch(attendees.save)}
        />
        {attendees.count > 0 && (
          <Button
            label="Lancer sans"
            variant="ghost"
            size="lg"
            clickAction={() => launch(attendees.none)}
          />
        )}
      </div>
      <span className="cl-asking__left">{left}</span>
      {error && !sheet && (
        <div role="alert">
          <Text as="p" color="primary" type="supporting">
            {error}
          </Text>
        </div>
      )}
      <AttendeesSheet
        isOpen={sheet}
        onClose={() => setSheet(false)}
        session={session}
        spaceName={spaceName}
        people={shown}
        known={people}
        attendees={attendees}
        past
        left={left}
        error={error}
        onPeopleChanged={onPeopleChanged}
        onError={setError}
      />
    </section>
  );
}

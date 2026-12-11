import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Heading } from "@astryxdesign/core/Heading";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { Check, ChevronRight } from "lucide-react";
import type { CorrectedView, EditInfo, NotCarried, Person, Session } from "../api.ts";
import { formatClock, formatDateTime } from "../format.ts";
import { editLabel, listedEdits, type ReviewModel } from "../transcript.ts";

export function KeyFigures({
  view,
  model,
  dev,
}: {
  view: CorrectedView;
  model: ReviewModel;
  dev: boolean;
}) {
  const voices = model.speakers.filter((s) => s.label !== null).length;
  // The duration is said under the title; here, what the review is about.
  return (
    <dl className="cl-figures">
      <div>
        <dt>voix</dt>
        <dd>{voices}</dd>
      </div>
      <div>
        <dt>{view.turns.length > 1 ? "répliques" : "réplique"}</dt>
        <dd>{view.turns.length.toLocaleString("fr-FR")}</dd>
      </div>
      {dev && (
        <div>
          <dt>mots horodatés</dt>
          <dd>{Math.round(view.timed_share * 100)} %</dd>
        </div>
      )}
    </dl>
  );
}

/** Who was there, checked after the fact. It does not reprocess anything. */
export function Attendees({
  session,
  people,
  onSave,
}: {
  session: Session;
  people: Person[];
  onSave: (ids: number[], unnamed: number | null) => Promise<void>;
}) {
  const [ids, setIds] = useState<number[]>(session.attendee_ids);
  const [unnamed, setUnnamed] = useState<number | null>(
    session.unnamed_attendees,
  );
  const [error, setError] = useState<string | null>(null);
  // Read again every 2 s during a processing: reset only when what is saved changed,
  // not at each new array, so that boxes being checked are not undone.
  const saved = session.attendee_ids.slice().sort().join();
  useEffect(() => {
    setIds(session.attendee_ids);
    setUnnamed(session.unnamed_attendees);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `saved` stands for the ids
  }, [saved, session.unnamed_attendees]);
  const changed =
    ids.slice().sort().join() !== saved || unnamed !== session.unnamed_attendees;
  const shown = people.filter(
    (p) => !p.archived || session.attendee_ids.includes(p.id),
  );
  return (
    <section>
      {shown.length === 0 ? (
        <Text type="supporting">
          Aucune personne dans l'espace « {session.space_name} » : ajoutez-en
          depuis la page Espaces, ou en nommant une voix.
        </Text>
      ) : (
        <div className="cl-checklist">
          {shown.map((p) => (
            <CheckboxInput
              key={p.id}
              label={p.name}
              description={
                p.kind === "guest" ? "invité" : (p.role ?? undefined)
              }
              value={ids.includes(p.id)}
              onChange={(checked) =>
                setIds((before) =>
                  checked
                    ? [...before, p.id]
                    : before.filter((x) => x !== p.id),
                )
              }
            />
          ))}
        </div>
      )}
      <div style={{ width: 200 }}>
        <NumberInput
          label="Présents non nommés"
          value={unnamed}
          isOptional
          onChange={(v) =>
            setUnnamed(Number.isFinite(v) && v >= 1 ? Math.round(v) : null)
          }
        />
      </div>
      {changed && (
        <div>
          <Button
            size="sm"
            variant="primary"
            label="Enregistrer les présents"
            clickAction={async () => {
              try {
                await onSave(ids, unnamed);
                setError(null);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          />
          <Text type="supporting" as="p">
            Le traitement déjà fait n'est pas relancé.
          </Text>
        </div>
      )}
      {error && (
        <Text as="p" color="primary" type="supporting">
          {error}
        </Text>
      )}
    </section>
  );
}

/** Every correction, latest first; undone ones stay listed (nothing is erased). Those not
 *  carried over to this version come first, to take back at their passage (ADR 0097). */
export function CorrectionsHistory({
  edits,
  toRedo = [],
  onGo,
  onUndo,
  onRedo,
}: {
  edits: EditInfo[];
  toRedo?: NotCarried[];
  onGo?: (item: NotCarried) => void;
  onUndo: (id: number) => Promise<void>;
  onRedo: (id: number) => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (edits.length === 0 && toRedo.length === 0) return null;
  const latest = listedEdits(edits);
  const listed = all ? latest : latest.slice(0, SHOWN_EDITS);
  const run = (action: () => Promise<void>) => async () => {
    try {
      await action();
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section>
      <div className="cl-side__line">
        <Heading level={3}>Corrections</Heading>
        <Text type="supporting">{latest.length}</Text>
      </div>
      {toRedo.length > 0 && (
        <div className="cl-history__redo">
          <p className="cl-history__kicker">À REPRENDRE · {toRedo.length}</p>
          {toRedo.map((c) => (
            <button
              key={c.edit_id}
              type="button"
              className="cl-history__go"
              onClick={() => onGo?.(c)}
            >
              <time>{c.at_s != null ? formatClock(c.at_s) : ""}</time>
              <span>{c.text ?? c.description}</span>
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
            </button>
          ))}
        </div>
      )}
      <ol className="cl-history">
        {listed.map((e) => (
          <li key={e.id} data-reverted={e.reverted || undefined}>
            <span className="cl-history__text">
              <Text hasStrikethrough={e.reverted}>{editLabel(e, edits)}</Text>
              <Text type="supporting">{formatDateTime(e.created_at)}</Text>
            </span>
            {e.already && !e.reverted ? (
              <Tooltip content="La nouvelle version l'écrit déjà" placement="start">
                <span
                  className="cl-history__said"
                  role="img"
                  tabIndex={0}
                  aria-label="La nouvelle version l'écrit déjà"
                >
                  <Check size={11} strokeWidth={3} aria-hidden />
                </span>
              </Tooltip>
            ) : e.reverted && e.redone ? (
              <Text type="supporting">rétablie plus loin</Text>
            ) : e.reverted ? (
              <Button
                size="sm"
                variant="ghost"
                label="Rétablir"
                clickAction={run(() => onRedo(e.id))}
              />
            ) : (
              <Button
                size="sm"
                variant="ghost"
                label="Annuler"
                clickAction={run(() => onUndo(e.id))}
              />
            )}
          </li>
        ))}
      </ol>
      {latest.length > SHOWN_EDITS && (
        <div>
          <Button
            size="sm"
            variant="ghost"
            label={
              all
                ? "N'afficher que les dernières"
                : `Voir les ${latest.length - SHOWN_EDITS} autres`
            }
            onClick={() => setAll(!all)}
          />
        </div>
      )}
      {error && (
        <Text as="p" color="primary" type="supporting">
          {error}
        </Text>
      )}
    </section>
  );
}

/** The corrections listed at first: the latest; the others on demand (none hidden). */
const SHOWN_EDITS = 3;

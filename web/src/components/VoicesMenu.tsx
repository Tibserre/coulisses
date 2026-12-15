import { useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Popover } from "@astryxdesign/core/Popover";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { Check, User, X } from "lucide-react";
import type { Person, Speaker } from "../api.ts";
import { formatDuration, plural } from "../format.ts";
import { recognised } from "../transcript.ts";
import { speakerInk, speakerTint } from "../theme/shared.ts";
import { Face } from "./AttendeesSheet.tsx";

/** Places in the pile, as for who is there while recording: beyond, « +N ». */
const PILE = 6;

const initial = (name: string) => name.trim().charAt(0).toLocaleUpperCase("fr");

/** A voice's disc: its person's face, else its initial in its colour (a free name, a
 *  character), else an empty place. */
export function VoiceFace({
  voice,
  people,
  size = "md",
}: {
  voice: Speaker;
  people: Person[];
  size?: "sm" | "md" | "lg";
}) {
  const person = people.find((p) => p.id === voice.person_id);
  if (person && !voice.character) return <Face person={person} size={size} />;
  // A character (ADR 0091): who plays it, and its rounded square over it.
  if (voice.character)
    return (
      <span className="cl-double" data-size={size}>
        {person && <Face person={person} size={size} />}
        <span
          className="cl-face"
          data-size={size}
          data-role
          style={{
            background: speakerTint(voice.color_slot ?? 0),
            color: speakerInk(voice.color_slot ?? 0),
          }}
          aria-hidden
        >
          {initial(voice.character)}
        </span>
      </span>
    );
  if (!voice.named) return <Face size={size} />;
  return (
    <span
      className="cl-face"
      data-size={size}
      style={{
        background: speakerTint(voice.color_slot ?? 0),
        color: speakerInk(voice.color_slot ?? 0),
      }}
      aria-hidden
    >
      {initial(voice.name)}
    </span>
  );
}

/** A voice recognised, not yet named (ADR 0057): the person's initial in their colour, in a
 *  dashed ring: only a proposal until a yes (P3). */
export function ProposedFace({
  speaker,
  size = "sm",
}: {
  speaker: Speaker;
  size?: "sm" | "md";
}) {
  const proposal = speaker.proposal;
  if (!proposal) return <Face size={size} />;
  return (
    <span
      className="cl-face"
      data-size={size}
      data-proposed
      style={{
        background: speakerTint(proposal.color_slot),
        color: speakerInk(proposal.color_slot),
      }}
      aria-hidden
    >
      {initial(proposal.name)}
    </span>
  );
}

/** « C'est Marie ? » answered: no (kept, the same question does not come back) or yes. */
export function YesNo({
  name,
  merge = false,
  disabled = false,
  onAnswer,
}: {
  name: string;
  merge?: boolean;
  disabled?: boolean;
  onAnswer: (yes: boolean) => void;
}) {
  const no = `Non, ce n'est pas ${name}`;
  const yes = merge ? `Oui, c'est aussi ${name} : réunir les deux voix` : `Oui, c'est ${name}`;
  return (
    <span className="cl-yn">
      <button
        type="button"
        className="cl-yn__no"
        aria-label={no}
        title={no}
        disabled={disabled}
        onClick={() => onAnswer(false)}
      >
        <X size={14} strokeWidth={2} />
      </button>
      <button
        type="button"
        className="cl-yn__yes"
        aria-label={yes}
        title={yes}
        disabled={disabled}
        onClick={() => onAnswer(true)}
      >
        <Check size={14} strokeWidth={2.25} />
      </button>
    </span>
  );
}

/** A voice without a name, small: the empty place of « Qui parle ? » (dashed, a silhouette). */
function EmptyVoice() {
  return (
    <span className="cl-face" data-empty data-voice aria-hidden>
      <User size={15} strokeWidth={1.75} />
    </span>
  );
}

/** The voices of a session as one button (ADR 0090, 0093): the named ones stacked, then an
 *  empty place for each one to name, six places at most, then « +N » in grey; a click lists
 *  them all, those to name first (the one being named at the top), a rule, then the named ones, each with its speaking time. Two voices of the same
 *  person are offered to be merged there. With no voice named, a click in the session's header
 *  opens the most talkative one. */
export function VoicesMenu({
  voices,
  toName,
  people,
  current = null,
  twins = [],
  tip,
  open: openProp,
  onOpenChange,
  onPick,
  onMerge,
  onAnswer,
  answering = false,
}: {
  /** Every voice with a label. */
  voices: Speaker[];
  /** Those without a name, in the order they are named. */
  toName: Speaker[];
  people: Person[];
  /** The voice being named: first in the list, marked. */
  current?: Speaker | null;
  twins?: [Speaker, Speaker][];
  /** Said on hover (« Nommer les voix »). */
  tip?: string;
  onPick: (voice: Speaker) => void;
  onMerge?: (pair: [Speaker, Speaker]) => void;
  /** The list opened from outside (« Une par une »). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** No / yes to a voice recognised (ADR 0057): with it, they are listed first, asked. */
  onAnswer?: (voice: Speaker, yes: boolean) => void;
  /** An answer is on its way: the no / yes wait. */
  answering?: boolean;
}) {
  const [own, setOwn] = useState(false);
  const open = openProp ?? own;
  const setOpen = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const button = useRef<HTMLButtonElement>(null);
  const named = voices.filter((v) => v.named);
  const asked = onAnswer ? recognised(voices, people) : [];
  const isAsked = (v: Speaker) => asked.some((r) => r.voice === v);
  // Each voice keeps its place (as while recording): the named, the recognised (dashed, in
  // their person's colour), then an empty place for each one to name; past the pile's
  // places, « +N ».
  const places = [...named, ...asked.map((r) => r.voice), ...toName.filter((v) => !isAsked(v))];
  const over = places.length > PILE ? places.length - (PILE - 1) : 0;
  const shown = over ? places.slice(0, PILE - 1) : places;
  const faces = (
    <span className="cl-faces">
      {shown.map((v) =>
        v.named ? (
          <VoiceFace key={v.label} voice={v} people={people} size="sm" />
        ) : isAsked(v) ? (
          <ProposedFace key={v.label} speaker={v} />
        ) : (
          <EmptyVoice key={v.label} />
        ),
      )}
      {over > 0 && (
        <span className="cl-face" data-over aria-hidden>
          +{over}
        </span>
      )}
    </span>
  );
  const row = (v: Speaker) => (
    <li key={v.label}>
      <button
        type="button"
        className="cl-spacepick__item"
        aria-current={v === current || undefined}
        onClick={() => {
          setOpen(false);
          onPick(v);
        }}
      >
        <VoiceFace voice={v} people={people} size="sm" />
        <span className="cl-spacepick__what">{v.name}</span>
        <span className="cl-who__time">{formatDuration(v.seconds)}</span>
      </button>
    </li>
  );
  const ask = ({ voice, person, merge }: (typeof asked)[number]) => (
    <li key={voice.label} className="cl-voices__asked">
      <ProposedFace speaker={voice} />
      <span className="cl-spacepick__what">{person.name} ?</span>
      <span className="cl-who__time">{formatDuration(voice.seconds)}</span>
      <YesNo
        name={person.name}
        merge={merge}
        disabled={answering}
        onAnswer={(yes) => onAnswer?.(voice, yes)}
      />
    </li>
  );
  const left = toName.filter((v) => v !== current && !isAsked(v));
  const first = current && !current.named ? [current, ...left] : left;
  // Nothing named yet: the empty places, and straight to the voice to name first.
  if (named.length === 0 && !current && asked.length === 0) {
    if (toName.length === 0) return null; // no voice that speaks: nothing to name
    return (
      <>
        <button
          ref={button}
          type="button"
          className="cl-pile cl-who__pile"
          aria-label={
            toName.length === 1
              ? "La voix n'a pas encore de nom. La nommer"
              : `Les ${toName.length} voix n'ont pas encore de nom. Les nommer`
          }
          onClick={() => onPick(toName[0])}
        >
          {faces}
        </button>
        {tip && <Tooltip anchorRef={button} content={tip} />}
      </>
    );
  }
  return (
    <>
      <Popover
        isOpen={open}
        onOpenChange={setOpen}
        label="Les voix de la séance"
        placement="below"
        alignment="start"
        width={asked.length ? 348 : 280}
        padding={1}
        content={
          <ul className="cl-spacepick" aria-label="Les voix de la séance">
            {asked.length > 0 && (
              <li className="cl-linevoices__title">
                Reconnues <Badge label="Bêta" />
              </li>
            )}
            {asked.map(ask)}
            {asked.length > 0 && first.length > 0 && (
              <li className="cl-who__rule" aria-hidden />
            )}
            {first.map(row)}
            {named.length > 0 && (first.length > 0 || asked.length > 0) && (
              <li className="cl-who__rule" aria-hidden />
            )}
            {named.map(row)}
            {onMerge &&
              twins.map((pair) => (
                <li key={`${pair[0].label}+${pair[1].label}`}>
                  <button
                    type="button"
                    className="cl-spacepick__item cl-voices__merge"
                    title="Les deux voix n'en font plus qu'une (Cmd-Z pour annuler)"
                    onClick={() => {
                      setOpen(false);
                      onMerge(pair);
                    }}
                  >
                    Réunir les deux {pair[0].name}
                  </button>
                </li>
              ))}
          </ul>
        }
      >
        <button
          ref={button}
          type="button"
          className="cl-pile cl-who__pile"
          aria-label={`${tip ? `${tip} : ` : ""}${plural(named.length, "voix nommée", "voix nommées")}, ${asked.length ? `${plural(asked.length, "reconnue", "reconnues")}, ` : ""}${plural(toName.length - asked.length, "à nommer", "à nommer")}. Voir les voix`}
        >
          {faces}
        </button>
      </Popover>
      {tip && !open && <Tooltip anchorRef={button} content={tip} />}
    </>
  );
}

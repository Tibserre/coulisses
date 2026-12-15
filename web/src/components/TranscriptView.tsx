import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Popover } from "@astryxdesign/core/Popover";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  BookmarkPlus,
  Check,
  Flag,
  Pencil,
  X,
  PenLine,
  Star,
  ChevronRight,
  Ellipsis,
  Pause,
  Play,
  RotateCcw,
  SpellCheck,
} from "lucide-react";
import { motion } from "motion/react";
import { ServiceError } from "../api.ts";
import type {
  EditRequest,
  NotCarried,
  Person,
  PhaseKind,
  Speaker,
  Word as WordData,
} from "../api.ts";
import { formatClock, formatDuration, plural } from "../format.ts";
import { speakerInk } from "../theme/shared.ts";
import { ProposedFace, YesNo } from "./VoicesMenu.tsx";
import type {
  PhaseRow,
  PlaceRow,
  RestoredRow,
  ReviewModel,
  Row,
  TurnRow,
} from "../transcript.ts";
import {
  askFor,
  playFrom,
  KIND_LABEL,
  putBackVoice,
  isDoubtful,
  speakerTitle,
  timeButton,
  wordTip,
} from "../transcript.ts";
import type { Playback } from "../usePlayback.ts";

/** The art direction's curve: lively start, soft landing, no bounce. */
const GLIDE = { duration: 0.16, ease: [0.22, 1, 0.36, 1] } as const;

/** What the lines need to correct the transcript. */
export interface Editing {
  people: Person[];
  correct: (correction: EditRequest) => Promise<void>;
  addGuest: (name: string) => Promise<Person>;
  resetText: (turn: number) => Promise<void>;
  /** A request to put the cursor in a line's text (E), by its index in the run. */
  editingTurn: number | null;
  setEditingTurn: (turn: number | null) => void;
  /** Opens « Qui parle ? » on this voice (ADR 0090). */
  nameVoice: (label: string) => void;
  /** No / yes to the voice a line's speaker seems to be (ADR 0057). */
  answerVoice: (voice: Speaker, yes: boolean) => void;
  /** The space has « Jeu et personnages » (ADR 0091): the chapters say their genre. */
  theatre: boolean;
  selected: ReadonlySet<number>;
  toggleSelected: (turn: number, extend: boolean) => void;
  /** Fold or unfold a chapter, by its first line. */
  toggleFolded: (turn: number) => void;
  /** A line's text or a chapter title is being typed into: the page keeps the version on
   *  screen until it is left (a newer one would put other lines under the cursor). */
  setTyping: (on: boolean) => void;
  /** Shows this voice's lines only. */
  showSpeaker: (label: string) => void;
  /** The chapters are being written (ADR 0061): shown, not changed until they are set. */
  chaptersProvisional: boolean;
  /** Corrections not carried over to this version, by the line that covers their passage
   *  (ADR 0097): a mark there, and « Remettre votre correction ? ». */
  toRedo: ReadonlyMap<number, NotCarried[]>;
  /** The one whose question is open, by its id. */
  asking: number | null;
  ask: (editId: number | null) => void;
  /** Yes puts it back on the line, no leaves it; null closes the question undecided. */
  answer: (editId: number, putBack: boolean | null) => Promise<void>;
}

/** Refused because the version shown changed meanwhile: nothing was written, and the page
 *  gives the typed text back; the draft is not sent again, to another version's line. */
function versionChanged(e: unknown): boolean {
  return e instanceof ServiceError && e.status === 409;
}

export function inkOf(speaker: Speaker): string {
  return speaker.color_slot != null
    ? speakerInk(speaker.color_slot)
    : "var(--coulisses-speaker-unknown-ink)";
}

/** A word as text. Marks (current word, doubtful, added, glossary) and their hover tip
 *  are drawn with CSS, so that the line's text, typed into or copied, is exactly its
 *  words (a native title does not show inside an editable line). */
function Word({
  word,
  index,
  isCurrent,
  playable,
}: {
  word: WordData;
  index: number;
  isCurrent: boolean;
  /** A click plays from it: only a word with a measured start (P2), outside typing. */
  playable: boolean;
}) {
  const doubtful = isDoubtful(word);
  const tip = wordTip(word);
  return (
    <span
      className="cl-word"
      data-word={index}
      data-playable={playable || undefined}
      data-current={isCurrent || undefined}
      data-unsure={doubtful || undefined}
      data-added={word.added || undefined}
      data-suggestion={word.suggestion ? true : undefined}
      data-tip-kind={tip?.kind}
      data-tip={tip?.text}
      aria-description={tip?.label}
      style={
        tip?.percent != null
          ? ({ "--cl-conf": tip.percent } as React.CSSProperties)
          : undefined
      }
    >
      {isCurrent && (
        <motion.span
          layoutId="mot-courant"
          className="cl-word__current"
          transition={GLIDE}
          aria-hidden
        />
      )}
      {word.text}
    </span>
  );
}

function TimeLink({
  t,
  isCurrent,
  onSeek,
  playing = false,
  onToggle,
}: {
  t: number | null;
  isCurrent: boolean;
  onSeek: (t: number) => void;
  /** This line is being heard: its button pauses, in sight without hovering. */
  playing?: boolean;
  /** Given on the line being heard: pause there, or go on where the sound stopped. */
  onToggle?: () => void;
}) {
  if (t == null) {
    return (
      <span className="cl-time" title="Début non mesuré">
        —
      </span>
    );
  }
  const button = timeButton(t, isCurrent && !!onToggle, playing);
  return (
    <button
      type="button"
      className="cl-time"
      data-current={isCurrent || undefined}
      data-playing={playing || undefined}
      onClick={(e) => {
        if (button.toggles && onToggle) onToggle();
        else onSeek(t);
        // Hand the keyboard back to the player: Space plays or pauses again.
        e.currentTarget.blur();
      }}
      aria-label={button.label}
    >
      <span className="cl-time__label">{formatClock(t)}</span>
      <span className="cl-time__play" aria-hidden>
        {playing ? (
          <Pause size={14} strokeWidth={2} fill="currentColor" />
        ) : (
          <Play size={14} strokeWidth={2} fill="currentColor" />
        )}
      </span>
    </button>
  );
}

/** Give lines to another voice, or to a new one: this is how a voice is split. */
export function GiveToPanel({
  voices,
  except,
  onGive,
}: {
  voices: Speaker[];
  except: string | null;
  onGive: (target: string | null) => void;
}) {
  return (
    <ul className="cl-namepanel__list" aria-label="Donner à">
      <li>
        <button
          type="button"
          className="cl-namepanel__person"
          onClick={() => onGive(null)}
        >
          <span
            className="cl-dot"
            style={{ background: "var(--coulisses-speaker-unknown-ink)" }}
            aria-hidden
          />
          <span>Une nouvelle voix</span>
        </button>
      </li>
      {voices
        .filter((v) => v.label !== null && v.label !== except)
        .map((v) => (
          <li key={v.label}>
            <button
              type="button"
              className="cl-namepanel__person"
              onClick={() => onGive(v.label)}
            >
              <span
                className="cl-dot"
                style={{ background: inkOf(v) }}
                aria-hidden
              />
              <span>{speakerTitle(v)}</span>
            </button>
          </li>
        ))}
    </ul>
  );
}

/** « Cette réplique est de » (ADR 0090): a click on a line's name lists the voices of the
 *  session, with their speaking time; another one takes the line, and « Renommer toute la
 *  voix de … » opens « Qui parle ? » on it. */
function LineVoices({
  voices,
  speaker,
  onGive,
  onRename,
}: {
  voices: Speaker[];
  speaker: Speaker;
  onGive: (target: string) => void;
  onRename: () => void;
}) {
  return (
    <div className="cl-linevoices">
      <p className="cl-linevoices__title">Cette réplique est de</p>
      <ul className="cl-spacepick" aria-label="Cette réplique est de">
        {voices
          .filter((v) => v.label !== null)
          .map((v) => (
            <li key={v.label}>
              <button
                type="button"
                className="cl-spacepick__item"
                aria-current={v.label === speaker.label || undefined}
                aria-disabled={v.label === speaker.label || undefined}
                onClick={() => v.label !== speaker.label && onGive(v.label!)}
              >
                <span
                  className="cl-dot"
                  style={{ background: inkOf(v) }}
                  aria-hidden
                />
                <span className="cl-spacepick__what">{speakerTitle(v)}</span>
                <span className="cl-who__time">
                  {formatDuration(v.seconds)}
                </span>
              </button>
            </li>
          ))}
      </ul>
      {speaker.label !== null && (
        <button
          type="button"
          className="cl-spacepick__item cl-linevoices__rename"
          onClick={onRename}
        >
          Renommer toute la voix de {speaker.name}…
        </button>
      )}
    </div>
  );
}

function placeCaretAtEnd(element: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** The text of a line, typed into directly. Leaving it (or Enter) saves; Escape gives
 *  back what was there. Cmd-Z undoes typing while in it; outside, it undoes the last
 *  correction (the page handles that). A draft is never lost: refused, it stays on screen
 *  to be fixed; scrolled out of view, it is saved (P8). */
function EditableText({
  turn,
  currentWord,
  editing,
  onSeek,
  onPause,
}: {
  turn: TurnRow["turn"];
  currentWord: number | null;
  editing: Editing;
  onSeek: (t: number) => void;
  onPause: () => void;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const cancel = useRef(false);
  /** What was typed and not saved yet; null when the line shows its saved text. */
  const draft = useRef<string | null>(null);
  // Typing, or saving what was typed: the line is left alone (no current-word mark).
  const [active, setActive] = useState(false);
  // Remounting the paragraph after each edit gives React back a DOM it knows.
  const [version, setVersion] = useState(0);
  /** Typed into (a double-click, E, Enter): until then a click on a word plays from it. */
  const [editable, setEditable] = useState(false);
  /** Where the cursor goes once the line can be typed into: a word selected, or the end. */
  const caret = useRef<number | "end" | null>(null);
  const text = turn.words.map((w) => w.text).join(" ");
  const { correct, editingTurn, setEditingTurn, setTyping } = editing;

  // E (or any request) puts the cursor at the end of this line.
  useLayoutEffect(() => {
    if (editingTurn === turn.index) {
      caret.current = "end";
      setEditable(true);
      setEditingTurn(null);
    }
  }, [editingTurn, turn.index, setEditingTurn]);

  // Made editable: the cursor goes where it was asked, the word double-clicked selected.
  useLayoutEffect(() => {
    const p = ref.current;
    const at = caret.current;
    if (!editable || !p || at === null) return;
    caret.current = null;
    p.focus();
    // Already focused (the double-click's press, or Tab then Enter): no focus event comes.
    setActive(true);
    setTyping(true);
    const word = typeof at === "number" ? p.querySelector(`[data-word="${at}"]`) : null;
    if (!word) return placeCaretAtEnd(p);
    const range = document.createRange();
    range.selectNodeContents(word);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, [editable]);

  const edit = (at: number | "end") => {
    onPause();
    caret.current = at;
    setEditable(true);
  };

  // Scrolled out of the virtual list while typed into: save what was typed.
  useEffect(
    () => () => {
      const typed = draft.current?.replace(/\s+/g, " ").trim();
      if (typed && typed !== text)
        void correct({
          kind: "edit_text",
          turn: turn.index,
          text: typed,
        }).catch(() => undefined);
    },
    [correct, text, turn.index],
  );

  const finish = async () => {
    const typed = (ref.current?.innerText ?? "").replace(/\s+/g, " ").trim();
    if (cancel.current || typed === text) {
      cancel.current = false;
      draft.current = null;
      setVersion((v) => v + 1);
      setActive(false);
      setEditable(false);
      return;
    }
    try {
      // An empty line is refused by the service, with its reason.
      await correct({ kind: "edit_text", turn: turn.index, text: typed });
      draft.current = null;
      setVersion((v) => v + 1);
      setActive(false);
      setEditable(false);
    } catch (e) {
      if (versionChanged(e)) {
        draft.current = null; // given back by the page, never sent to another version
        setVersion((v) => v + 1);
        setActive(false);
        setEditable(false);
      }
      // Otherwise refused (shown by the page): the draft stays on screen, to be fixed.
    }
  };

  return (
    <p
      key={`${version}:${text}`}
      ref={ref}
      data-find-key={turn.index}
      className="cl-words"
      contentEditable={editable ? "plaintext-only" : undefined}
      suppressContentEditableWarning
      spellCheck
      lang="fr"
      role="textbox"
      aria-readonly={!editable}
      tabIndex={editable ? undefined : 0}
      aria-label={
        editable
          ? "Texte de la réplique, modifiable"
          : "Texte de la réplique : un clic sur un mot l'écoute, un double-clic ou Entrée le corrige"
      }
      // A click on a word plays from its measured start (a drag selects, nothing plays);
      // a double-click types into the line, the word selected.
      onClick={(e) => {
        if (editable || !window.getSelection()?.isCollapsed) return;
        const at = (e.target as HTMLElement).closest("[data-word]")?.getAttribute("data-word");
        const start = playFrom(turn.words, at != null ? Number(at) : null);
        if (start != null) onSeek(start);
      }}
      onDoubleClick={(e) => {
        if (editable) return;
        const at = (e.target as HTMLElement).closest("[data-word]")?.getAttribute("data-word");
        edit(at != null ? Number(at) : "end");
      }}
      onFocus={() => {
        if (!editable) return;
        setActive(true);
        setTyping(true);
      }}
      onInput={() => {
        draft.current = ref.current?.innerText ?? "";
      }}
      onBlur={() => {
        if (!editable) return;
        setTyping(false);
        void finish();
      }}
      onKeyDown={(e) => {
        if (!editable) {
          if (e.key === "Enter") {
            e.preventDefault();
            edit("end");
          }
          return;
        }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          ref.current?.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel.current = true;
          ref.current?.blur();
        }
      }}
    >
      {turn.words.map((w, i) => (
        <span key={i}>
          <Word
            word={w}
            index={i}
            isCurrent={!active && currentWord === i}
            playable={!editable && w.start != null}
          />
          {i < turn.words.length - 1 ? " " : ""}
        </span>
      ))}
    </p>
  );
}

const TurnLine = memo(function TurnLine({
  row,
  currentWord,
  playing,
  onSeek,
  onToggle,
  onPause,
  editing,
  voices,
  startsChapter,
}: {
  row: TurnRow;
  onPause: () => void;
  /** The sound plays, and this line is the one heard. */
  playing: boolean;
  onToggle: () => void;
  /** A chapter already starts at this line. */
  startsChapter: boolean;
  /** Index of the word being heard in this line; null if it is not being heard. */
  currentWord: number | null;
  onSeek: (t: number) => void;
  editing: Editing;
  voices: Speaker[];
}) {
  const { turn, speaker } = row;
  const isCurrent = currentWord !== null;
  const isSelected = editing.selected.has(turn.index);
  const [giving, setGiving] = useState(false);
  // A voice recognised: « Marie ? » in her colour, a click asks (ADR 0057).
  const proposed = askFor(speaker, editing.people, voices);
  const give = (target: string) => {
    setGiving(false);
    void editing
      .correct({ kind: "reassign_turns", turns: [turn.index], target })
      .catch(() => undefined);
  };
  const suggestions = turn.words.filter((w) => w.suggestion);
  // Several may fall on this line: the one asked, else the first.
  const redos = editing.toRedo.get(turn.index);
  const redo = redos?.find((c) => c.edit_id === editing.asking) ?? redos?.[0];
  const mark = useRef<HTMLButtonElement>(null);

  const applyGlossary = () => {
    const text = turn.words.map((w) => w.suggestion ?? w.text).join(" ");
    void editing
      .correct({ kind: "edit_text", turn: turn.index, text })
      .catch(() => undefined);
  };

  return (
    <div
      className="cl-turn"
      // A line with a correction to take back says its name: the mark goes after it.
      data-continued={(row.continued && !redo) || undefined}
      data-current={isCurrent || undefined}
      data-selected={isSelected || undefined}
    >
      <div className="cl-turn__margin">
        <input
          type="checkbox"
          className="cl-turn__check"
          checked={isSelected}
          aria-label={
            turn.start != null
              ? `Sélectionner la réplique de ${formatClock(turn.start)}`
              : "Sélectionner cette réplique, sans horodatage"
          }
          onChange={() => undefined}
          onClick={(e) => editing.toggleSelected(turn.index, e.shiftKey)}
        />
        <TimeLink
          t={turn.start}
          isCurrent={isCurrent}
          onSeek={onSeek}
          playing={playing}
          onToggle={onToggle}
        />
      </div>
      <div className="cl-turn__body">
        <div className="cl-turn__head">
          <Popover
            isOpen={giving}
            onOpenChange={setGiving}
            label="Cette réplique est de"
            placement="below"
            alignment="start"
            width={280}
            padding={1}
            content={
              proposed ? (
                <div className="cl-lineask">
                  <ProposedFace speaker={speaker} />
                  <b className="cl-lineask__question">
                    {proposed.merge
                      ? `C'est aussi ${proposed.person.name} ?`
                      : `C'est ${proposed.person.name} ?`}
                  </b>
                  <YesNo
                    name={proposed.person.name}
                    merge={proposed.merge}
                    onAnswer={(yes) => {
                      setGiving(false);
                      editing.answerVoice(speaker, yes);
                    }}
                  />
                </div>
              ) : (
                <LineVoices
                  voices={voices}
                  speaker={speaker}
                  onGive={give}
                  onRename={() => {
                    setGiving(false);
                    if (speaker.label) editing.nameVoice(speaker.label);
                  }}
                />
              )
            }
          >
            <button
              type="button"
              className="cl-name"
              data-unnamed={(!speaker.named && !proposed) || undefined}
              data-proposed={proposed ? true : undefined}
              style={{
                color: proposed ? speakerInk(proposed.person.color_slot) : inkOf(speaker),
              }}
              title={
                proposed
                  ? `C'est ${proposed.person.name} ?`
                  : "À qui est cette réplique ? (N pour nommer la voix)"
              }
            >
              {proposed ? (
                <>
                  {proposed.person.name}
                  <span className="cl-name__doubt">?</span>
                </>
              ) : (
                speaker.name
              )}
              {speaker.played_by && (
                <span className="cl-name__played">
                  {" "}
                  · joué par {speaker.played_by}
                </span>
              )}
            </button>
          </Popover>
          {redo && (
            <button
              type="button"
              ref={mark}
              className="cl-redo__mark"
              aria-label="Une correction à reprendre"
              title="Une correction à reprendre"
              aria-haspopup="dialog"
              aria-expanded={editing.asking === redo.edit_id}
              onClick={() =>
                editing.ask(
                  editing.asking === redo.edit_id ? null : redo.edit_id,
                )
              }
            >
              <Pencil size={10} strokeWidth={2.25} aria-hidden />
            </button>
          )}
          {!speaker.named && !proposed && speaker.label !== null && (
            <button
              type="button"
              className="cl-turn__nommer"
              onClick={() => editing.nameVoice(speaker.label!)}
            >
              Nommer
            </button>
          )}
          <span className="cl-turn__actions">
            {suggestions.length > 0 && (
              <button
                type="button"
                className="cl-iconbtn"
                aria-label="Appliquer le glossaire"
                title={`Appliquer le glossaire : ${suggestions.map((w) => `${w.text} → ${w.suggestion}`).join(", ")}`}
                onClick={applyGlossary}
              >
                <SpellCheck size={14} strokeWidth={1.75} />
              </button>
            )}
            {!startsChapter && !editing.chaptersProvisional && (
              <button
                type="button"
                className="cl-iconbtn"
                aria-label="Commencer un chapitre ici"
                title="Commencer un chapitre ici (C)"
                onClick={() =>
                  void editing
                    .correct({ kind: "set_phase", turn: turn.index })
                    .catch(() => undefined)
                }
              >
                <BookmarkPlus size={14} strokeWidth={1.75} />
              </button>
            )}
            {turn.edited && (
              <button
                type="button"
                className="cl-iconbtn"
                aria-label="Revenir au texte d'origine"
                title="Revenir au texte d'origine"
                onClick={() =>
                  void editing.resetText(turn.index).catch(() => undefined)
                }
              >
                <RotateCcw size={14} strokeWidth={1.75} />
              </button>
            )}
          </span>
        </div>
        <EditableText
          turn={turn}
          currentWord={currentWord}
          editing={editing}
          onSeek={onSeek}
          onPause={onPause}
        />
        {redo && editing.asking === redo.edit_id && (
          <PutBackQuestion
            item={redo}
            line={false}
            speaker={null}
            answer={editing.answer}
            // Closed (answered or not): the focus goes back to the line's mark, if still there.
            onClosed={() => mark.current?.focus({ preventScroll: true })}
          />
        )}
      </div>
    </div>
  );
});

/** « Remettre votre correction ? » under the line that covers its passage (ADR 0097): what
 *  was typed on the previous version, then no and yes, drawn like « C'est Marie ? ». It
 *  floats, nothing moves. Enter is yes; Escape closes it, the correction stays to take back. */
function PutBackQuestion({
  item,
  line,
  speaker,
  answer,
  onClosed,
}: {
  item: NotCarried;
  /** The line itself is gone: « Remettre cette réplique ? », its voice above its text. */
  line: boolean;
  /** That line's voice; null when the service says none (no name shown). */
  speaker: Speaker | null;
  answer: Editing["answer"];
  onClosed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const yes = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    yes.current?.focus({ preventScroll: true });
    // After the line is brought to the centre: the whole question in sight, above the player.
    const timer = window.setTimeout(
      () =>
        sheet.current?.scrollIntoView({
          block: "nearest",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
        }),
      120,
    );
    return () => window.clearTimeout(timer);
  }, [item.edit_id]);
  const noLabel = line
    ? "Non, laisser la nouvelle version sans cette réplique"
    : "Non, garder le texte de la nouvelle version";
  const yesLabel = line
    ? "Oui, remettre cette réplique (Entrée)"
    : "Oui, remettre ma correction (Entrée)";
  const reply = (putBack: boolean | null) => async () => {
    setBusy(true);
    try {
      await answer(item.edit_id, putBack);
    } finally {
      setBusy(false);
      // Unmounted by now, or open on the next one: the focus was in it, give it back.
      window.setTimeout(() => {
        if (!document.activeElement || document.activeElement === document.body)
          onClosed();
      });
    }
  };
  return (
    <div
      ref={sheet}
      className="cl-redo"
      role="dialog"
      aria-label={
        line
          ? "Votre réplique de la version précédente"
          : "Votre correction de la version précédente"
      }
      // The page's keys (arrows, E, N, C…) stay out while it is open: Enter answers yes
      // on its button, Escape closes it undecided.
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") void reply(null)();
      }}
    >
      <p className="cl-redo__question">
        {line ? "Remettre cette réplique ?" : "Remettre votre correction ?"}
      </p>
      {speaker && (
        <p
          className="cl-name cl-redo__who"
          data-unnamed={!speaker.named || undefined}
          style={{ color: inkOf(speaker) }}
        >
          {speaker.name}
        </p>
      )}
      <p className="cl-redo__text">{item.text}</p>
      <span className="cl-redo__yesno">
        <button
          type="button"
          className="cl-who__no cl-redo__no"
          aria-label={noLabel}
          title={noLabel}
          disabled={busy}
          onClick={reply(false)}
        >
          <X size={20} strokeWidth={1.75} />
        </button>
        <button
          ref={yes}
          type="button"
          className="cl-who__yes cl-redo__yes"
          aria-label={yesLabel}
          title={yesLabel}
          disabled={busy}
          onClick={reply(true)}
        >
          <Check size={24} strokeWidth={2} />
        </button>
      </span>
    </div>
  );
}

/** Where a line the new version does not have was (ADR 0097): its time and the mark only,
 *  between its two neighbours; « Remettre cette réplique ? » under it. */
function PlaceLine({
  row,
  onSeek,
  editing,
  speaker,
}: {
  row: PlaceRow;
  onSeek: (t: number) => void;
  editing: Editing;
  speaker: Speaker | null;
}) {
  const { item } = row;
  const mark = useRef<HTMLButtonElement>(null);
  const open = editing.asking === item.edit_id;
  return (
    <div className="cl-turn">
      <div className="cl-turn__margin">
        <TimeLink t={row.start} isCurrent={false} onSeek={onSeek} />
      </div>
      <div className="cl-turn__body">
        <div className="cl-turn__head">
          <button
            type="button"
            ref={mark}
            className="cl-redo__mark"
            data-alone
            aria-label="Une réplique à reprendre"
            title="Une réplique à reprendre"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => editing.ask(open ? null : item.edit_id)}
          >
            <Pencil size={10} strokeWidth={2.25} aria-hidden />
          </button>
        </div>
        {open && (
          <PutBackQuestion
            item={item}
            line
            speaker={speaker}
            answer={editing.answer}
            onClosed={() => mark.current?.focus({ preventScroll: true })}
          />
        )}
      </div>
    </div>
  );
}

/** A line put back by the user (ADR 0097): read like the others. It has no measured words
 *  and is neither corrected nor given to another voice: it is undone from « Corrections ». */
function RestoredLine({
  row,
  onSeek,
}: {
  row: RestoredRow;
  onSeek: (t: number) => void;
}) {
  const { restored, speaker } = row;
  return (
    <div className="cl-turn">
      <div className="cl-turn__margin">
        <TimeLink t={restored.start} isCurrent={false} onSeek={onSeek} />
      </div>
      <div className="cl-turn__body">
        <div className="cl-turn__head">
          <span
            className="cl-name"
            data-unnamed={!speaker.named || undefined}
            style={{ color: inkOf(speaker) }}
          >
            {speaker.name}
          </span>
        </div>
        <p className="cl-words" data-find-key={row.key}>{restored.text}</p>
      </div>
    </div>
  );
}

const KINDS: PhaseKind[] = ["scene", "discussion", "other"];

/** A chapter's title, typed into directly (no box): Enter or leaving it saves, Escape
 *  gives back what was there. Refused, what was typed stays on screen (P8). */
function PhaseTitle({
  turn,
  title,
  correct,
  setTyping,
}: {
  turn: number;
  title: string;
  correct: Editing["correct"];
  setTyping: Editing["setTyping"];
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const cancel = useRef(false);
  const typing = useRef(false);

  // The text is set here, not rendered by React: typing changes the DOM.
  useEffect(() => {
    if (!typing.current && ref.current && ref.current.innerText !== title)
      ref.current.innerText = title;
  }, [title]);

  const finish = async () => {
    typing.current = false;
    const typed = (ref.current?.innerText ?? "").replace(/\s+/g, " ").trim();
    if (cancel.current || typed === title) {
      cancel.current = false;
      if (ref.current) ref.current.innerText = title;
      return;
    }
    await correct({ kind: "set_phase", turn, title: typed }).catch(
      (e: unknown) => {
        // The version changed meanwhile: given back by the page, the title shows again.
        if (versionChanged(e) && ref.current) ref.current.innerText = title;
      },
    );
  };

  return (
    <span
      ref={ref}
      className="cl-chapter__title"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck
      lang="fr"
      role="textbox"
      aria-label="Titre du chapitre, modifiable"
      data-placeholder="Nommer ce chapitre"
      onFocus={() => {
        typing.current = true;
        setTyping(true);
      }}
      onBlur={() => {
        setTyping(false);
        void finish();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          ref.current?.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel.current = true;
          ref.current?.blur();
        } else if ((e.metaKey || e.ctrlKey) && e.key === "a" && ref.current) {
          // Cmd-A selects the title, not the page (an inline editable does not on its own).
          e.preventDefault();
          const range = document.createRange();
          range.selectNodeContents(ref.current);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        }
      }}
    />
  );
}

/** A chapter's heading, centred between two rules: fold, title, kind, and its menu. */
const PhaseHeading = memo(function PhaseHeading({
  row,
  onSeek,
  editing,
}: {
  row: PhaseRow;
  onSeek: (t: number) => void;
  editing: Editing;
}) {
  const { phase, folded, opensSession } = row;
  const [menu, setMenu] = useState(false);
  const lines = phase.end_turn - phase.turn;
  const change = (request: EditRequest) => {
    setMenu(false);
    void editing.correct(request).catch(() => undefined);
  };
  if (editing.chaptersProvisional)
    // Being written (ADR 0061): read, never changed until the chapters are set.
    return (
      <div
        className="cl-chapter"
        data-kind={editing.theatre ? phase.kind : undefined}
        data-provisional
      >
        <div className="cl-turn__margin">
          <TimeLink t={phase.start} isCurrent={false} onSeek={onSeek} />
        </div>
        <div className="cl-chapter__body">
          <span className="cl-chapter__rule" aria-hidden />
          {editing.theatre && (
            <span className="cl-chapter__kind">{KIND_LABEL[phase.kind]}</span>
          )}
          <span className="cl-chapter__title">
            {phase.title || "Chapitre sans titre"}
          </span>
          <span className="cl-chapter__count">provisoire</span>
          <span className="cl-chapter__rule" aria-hidden />
        </div>
      </div>
    );
  return (
    <div
      className="cl-chapter"
      data-kind={editing.theatre ? phase.kind : undefined}
      data-folded={folded || undefined}
    >
      <div className="cl-turn__margin">
        <button
          type="button"
          className="cl-chapter__fold"
          aria-expanded={!folded}
          aria-label={folded ? "Déplier ce chapitre" : "Replier ce chapitre"}
          title={folded ? "Déplier ce chapitre" : "Replier ce chapitre"}
          onClick={() => editing.toggleFolded(phase.turn)}
        >
          <ChevronRight size={14} strokeWidth={2} aria-hidden />
        </button>
        <TimeLink t={phase.start} isCurrent={false} onSeek={onSeek} />
      </div>
      <div className="cl-chapter__body">
        <span className="cl-chapter__rule" aria-hidden />
        <span className="cl-chapter__kind">
          {phase.marked && (
            <Flag
              size={11}
              strokeWidth={2}
              aria-label="Coupure posée pendant la séance"
              className="cl-chapter__marked"
            />
          )}
          {editing.theatre && KIND_LABEL[phase.kind]}
        </span>
        <PhaseTitle
          turn={phase.turn}
          title={phase.title}
          correct={editing.correct}
          setTyping={editing.setTyping}
        />
        {folded && (
          <span className="cl-chapter__count">
            {plural(lines, "réplique", "répliques")}
          </span>
        )}
        <span className="cl-chapter__rule" aria-hidden />
        {(editing.theatre || !opensSession) && (
          <Popover
            isOpen={menu}
            onOpenChange={setMenu}
            label="Ce chapitre"
            width={260}
            content={
              <ul className="cl-namepanel__list" aria-label="Ce chapitre">
                {(editing.theatre ? KINDS : []).map((kind) => (
                  <li key={kind}>
                    <button
                      type="button"
                      className="cl-namepanel__person"
                      aria-current={kind === phase.kind || undefined}
                      disabled={kind === phase.kind}
                      onClick={() =>
                        change({
                          kind: "set_phase",
                          turn: phase.turn,
                          phase_kind: kind,
                        })
                      }
                    >
                      <span
                        className="cl-chapter__swatch"
                        data-kind={kind}
                        aria-hidden
                      />
                      <span>{KIND_LABEL[kind]}</span>
                    </button>
                  </li>
                ))}
                {!opensSession && (
                  <li>
                    <button
                      type="button"
                      className="cl-namepanel__person"
                      onClick={() =>
                        change({ kind: "remove_phase", turn: phase.turn })
                      }
                      title="Ses répliques rejoignent le chapitre précédent"
                    >
                      <span />
                      <span>Retirer cette coupure</span>
                    </button>
                  </li>
                )}
              </ul>
            }
          >
            <button
              type="button"
              className="cl-iconbtn cl-chapter__menu"
              aria-label="Changer ce chapitre"
              title="Changer ce chapitre"
            >
              <Ellipsis size={14} strokeWidth={1.75} />
            </button>
          </Popover>
        )}
      </div>
    </div>
  );
});

/** The whole transcript, virtualised: two hours are thousands of lines (rules/web.md). */
export function TranscriptView({
  model,
  pb,
  current,
  editing,
  reveal,
}: {
  model: ReviewModel;
  pb: Playback;
  current: { row: TurnRow; word: number } | null;
  editing: Editing;
  /** A line to bring to the centre (⌘F), by its search key (a line's index in the run, or
   *  a restored line's row key); a new object each time. */
  reveal?: { key: string } | null;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: model.rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 96,
    overscan: 8,
    getItemKey: (i) => model.rows[i].key,
  });

  const currentIndex = current ? model.rows.indexOf(current.row) : -1;
  const starts = new Set(model.phases.map((p) => p.turn));

  // An explicit move (click on a time, previous / next) brings the line to the centre.
  const lastMoves = useRef(pb.moves);
  useEffect(() => {
    if (pb.moves !== lastMoves.current && currentIndex >= 0) {
      lastMoves.current = pb.moves;
      virtualizer.scrollToIndex(currentIndex, { align: "center" });
    }
  }, [pb.moves, currentIndex, virtualizer]);

  // A line found (⌘F) comes to the centre, once, without moving the player: waited for
  // while its chapter unfolds, never again when the lines change after.
  const served = useRef<{ key: string } | null>(null);
  useEffect(() => {
    if (!reveal || served.current === reveal) return;
    const index = model.rows.findIndex(
      (r) => (r.kind === "turn" && String(r.turn.index) === reveal.key) || (r.kind === "restored" && r.key === reveal.key),
    );
    if (index < 0) return;
    served.current = reveal;
    virtualizer.scrollToIndex(index, { align: "center" });
  }, [reveal, model.rows, virtualizer]);

  // While playing, follow the sound only when the line leaves the screen, and never while
  // a line is being typed into. Never on first display.
  useEffect(() => {
    const typing = document.activeElement?.closest(".cl-words[contenteditable]") != null;
    if (!pb.playing || currentIndex < 0 || typing) return;
    const visible = virtualizer.getVirtualItems();
    const first = visible.find(
      (v) => v.start >= (virtualizer.scrollOffset ?? 0),
    );
    const last = visible[visible.length - 1];
    if (
      !first ||
      !last ||
      currentIndex < first.index ||
      currentIndex >= last.index
    ) {
      virtualizer.scrollToIndex(currentIndex, { align: "start" });
    }
  }, [currentIndex, pb.playing, virtualizer]);

  return (
    <div ref={scroller} className="cl-transcript" aria-label="Transcription">
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row: Row = model.rows[item.index];
          return (
            <div
              key={item.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                transform: `translateY(${item.start}px)`,
              }}
            >
              {row.kind === "turn" ? (
                <TurnLine
                  row={row}
                  currentWord={
                    current?.row.turn.index === row.turn.index
                      ? current.word
                      : null
                  }
                  playing={pb.playing && current?.row.turn.index === row.turn.index}
                  onSeek={pb.seek}
                  onToggle={pb.toggle}
                  onPause={pb.pause}
                  editing={editing}
                  voices={model.speakers}
                  startsChapter={starts.has(row.turn.index)}
                />
              ) : row.kind === "phase" ? (
                <PhaseHeading row={row} onSeek={pb.seek} editing={editing} />
              ) : row.kind === "moment" ? (
                <div className="cl-aside" data-kind="moment">
                  <TimeLink t={row.start} isCurrent={false} onSeek={pb.seek} />
                  <span>
                    <Star size={14} strokeWidth={1.75} aria-hidden /> Moment
                    clé, marqué pendant la séance
                  </span>
                </div>
              ) : row.kind === "note" ? (
                <div className="cl-aside" data-kind="note">
                  <TimeLink t={row.start} isCurrent={false} onSeek={pb.seek} />
                  <span>
                    <PenLine size={14} strokeWidth={1.75} aria-hidden />{" "}
                    {row.note.text}
                  </span>
                </div>
              ) : row.kind === "restored" ? (
                <RestoredLine row={row} onSeek={pb.seek} />
              ) : row.kind === "place" ? (
                <PlaceLine
                  row={row}
                  onSeek={pb.seek}
                  editing={editing}
                  speaker={putBackVoice(model.speakerOf, row.item)}
                />
              ) : row.kind === "others" ? (
                <div className="cl-others">
                  {plural(
                    row.count,
                    "réplique d'une autre voix",
                    "répliques d'autres voix",
                  )}
                </div>
              ) : (
                <div className="cl-gap">
                  <TimeLink t={row.start} isCurrent={false} onSeek={pb.seek} />
                  <span>
                    Passage non transcrit, {formatClock(row.start)} –{" "}
                    {formatClock(row.end)}. L'audio reste à écouter.
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

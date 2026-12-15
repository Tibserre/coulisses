import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Popover } from "@astryxdesign/core/Popover";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import {
  api,
  ServiceError,
  type EditRequest,
  type CorrectedView,
  type Language,
  type NotCarried,
  type Person,
  type PhasesStatus,
  type Project,
  type Rerun,
  type Session,
  type SessionDetail,
  type Space,
  type Speaker,
  type StageView,
} from "../api.ts";
import { FindBar } from "../components/FindBar.tsx";
import { PhaseStrip } from "../components/PhaseStrip.tsx";
import { PlayerBar } from "../components/PlayerBar.tsx";
import { ReviewSkeleton } from "../components/ReviewSkeleton.tsx";
import { ExportButton } from "../components/ExportButton.tsx";
import { SpeakerFocusBar } from "../components/SpeakerFocus.tsx";
import { WhoSpeaks } from "../components/WhoSpeaks.tsx";
import { VoicesMenu, YesNo } from "../components/VoicesMenu.tsx";
import { VoicesOffer } from "../components/VoicesOffer.tsx";
import { ProvenanceDialog } from "../components/ProvenanceDialog.tsx";
import {
  CorrectionsHistory,
  KeyFigures,
  Attendees,
} from "../components/ReviewSide.tsx";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import {
  BatteryMedium,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  Hourglass,
  Pencil,
} from "lucide-react";
import {
  ProcessingOutline,
  StopNote,
  RerunRunning,
} from "../components/ProcessingOutline.tsx";
import { StageList } from "../components/StageList.tsx";
import { useEngines } from "../components/Engines.tsx";
import { engineOf, waitsForUpdate } from "../engines.ts";
import { SessionChips } from "../components/RecordingContext.tsx";
import { AttendeesAsk } from "../components/AttendeesAsk.tsx";
import {
  LanguageDownloadDialog,
  LanguageWait,
  SessionLanguage,
  useLanguages,
} from "../components/Languages.tsx";
import {
  GiveToPanel,
  TranscriptView,
  inkOf,
  type Editing,
} from "../components/TranscriptView.tsx";
import { SummaryView } from "../components/SummaryView.tsx";
import {
  RerunDialog,
  VersionsSection,
} from "../components/VersionsSection.tsx";
import { SessionMenu, type Asking } from "../components/SessionMenu.tsx";
import { audioLine } from "../retention.ts";
import { libraryChanged } from "../library.ts";
import { RERUN_NAME, attendeesNotTaken } from "../versions.ts";
import { extraTracks } from "../tracks.ts";
import { takeStopProblem } from "../stopNotice.ts";
import { EditableTitle } from "../components/EditableTitle.tsx";
import { formatBytes, formatDate, formatDuration, plural } from "../format.ts";
import {
  buildModel,
  changesChapters,
  focusModel,
  redoByLine,
  atPassage,
  voiceTurns,
  voicesToName,
  liveEditsKey,
  editLabel,
  listedEdits,
  phaseOf,
  toggleSelection,
  turnAt,
  speakerMarks,
  wordAt,
  recognised,
  askedTogether,
  offerDue,
  whoAsk,
} from "../transcript.ts";
import { finishingOver } from "../processing.ts";
import { usePlayback } from "../usePlayback.ts";
import { nextHeardVersion } from "../heardVersion.ts";
import { useDevMode } from "../devMode.ts";
import { describeStageError } from "../errors.ts";

/** Keys typed into a text field keep their meaning; on a button or a checkbox, N and E
 *  still work. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target.isContentEditable ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  )
    return true;
  if (target instanceof HTMLInputElement)
    return !["checkbox", "radio", "range", "button"].includes(target.type);
  return false;
}

export function SessionPage({
  id,
  at = null,
  tab: initialTab = null,
  projects = [],
  spaces = [],
  onUpdateEngine,
}: {
  id: string;
  /** Opens the window that updates the engine (ADR 0100). */
  onUpdateEngine: () => void;
  /** For the space's settings (« Jeu et personnages », ADR 0091). */
  spaces?: Space[];
  /** A measured time to open at (a search hit). */
  at?: number | null;
  tab?: "summary" | null;
  projects?: Project[];
}) {
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [view, setView] = useState<CorrectedView | null>(null);
  // The summary shown in « Résumé », the one « Exporter » takes (ADR 0098).
  const [shownSummary, setShownSummary] = useState<number | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [provenanceOf, setProvenanceOf] = useState<StageView | null>(null);
  const [editingTurn, setEditingTurn] = useState<number | null>(null);
  /** Opens « Qui parle ? » on a voice; set once the voices are known (below). */
  const nameVoiceRef = useRef<(label: string) => void>(() => undefined);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [lastSelected, setLastSelected] = useState<number | null>(null);
  const [giving, setGiving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [voicesOpen, setVoicesOpen] = useState(false);
  /** A voice was named on this page: in a space that does not recognise voices, the
   *  offer to turn it on follows (ADR 0103). */
  const [namedHere, setNamedHere] = useState(false);
  /** An answer to a voice recognised is on its way: no second one meanwhile. */
  const [answering, setAnswering] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [stopProblem, setStopProblem] = useState<string | null>(null);
  // Said by the stop of the recording that just opened this page (P8).
  useEffect(() => setStopProblem(takeStopProblem(id)), [id]);
  const [incomplete, setIncomplete] = useState<string | null>(null);
  // One reading at a time (ADR 0060): the transcript, or the summaries. The page opens on
  // the transcript; a search hit in a summary opens the summaries.
  const [reading, setReading] = useState<"transcript" | "summary">(
    initialTab === "summary" ? "summary" : "transcript",
  );
  useEffect(() => {
    if (initialTab === "summary") setReading("summary");
  }, [initialTab]);
  /** Read once: kept drawn after, so that coming back finds it as it was left. */
  const [summaryDrawn, setSummaryDrawn] = useState(initialTab === "summary");
  useEffect(() => {
    if (reading === "summary") setSummaryDrawn(true);
  }, [reading]);
  // The details of the session, each where it is looked for (ADR 0062): the attendees in
  // the breadcrumb, the corrections beside the switch, the versions in « ⋯ ».
  const [attendeesOpen, setAttendeesOpen] = useState(false);
  const [correctionsOpen, setCorrectionsOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [rerunOpen, setRerunOpen] = useState(false);
  // A confirmation of « ⋯ » asked from the processing screen (stop it, delete the session).
  const [menuRequest, setMenuRequest] = useState<Asking>(null);
  const menuRequestRead = useCallback(() => setMenuRequest(null), []);
  const [rerunFrom, setRerunFrom] = useState<Rerun>("all");
  // The language asked above the title for the new text (ADR 0072), else the shown one's.
  const [rerunLanguage, setRerunLanguage] = useState<string | null>(null);
  const { languages, reload: reloadLanguages } = useLanguages(setMenuError);
  /** A language chosen though not on this Mac: its download offered. */
  const [toDownload, setToDownload] = useState<Language | null>(null);
  const openVersions = (part?: string) => {
    setVersionsOpen(true);
    if (part)
      // Once it is drawn: that part, in view.
      window.setTimeout(
        () =>
          document
            .getElementById(part)
            ?.scrollIntoView({ behavior: "smooth", block: "start" }),
        80,
      );
  };
  /** « Qui parle ? » (ADR 0090): the voice being named, its name when it was taken (a new
   *  name, or a merge, goes on to the next voice), and its place among the voices to name. */
  const [guide, setGuide] = useState<{
    label: string;
    name: string;
    at: number;
  } | null>(null);
  /** Chapters folded by the user, by their first line. */
  const [folded, setFolded] = useState<Set<number>>(new Set());
  const [phasesStatus, setPhasesStatus] = useState<PhasesStatus | null>(null);
  const pb = usePlayback();
  /** The version of the file heard, the last one known (a null meanwhile changes nothing):
   *  in the audio's address, so that a file replaced under an open page (a conversion
   *  overnight) is loaded anew, not read in pieces of two files (spec §7.2, ADR 0074). */
  const [heardVersion, setHeardVersion] = useState<string | null>(null);
  const dev = useDevMode();

  const refresh = useCallback(async () => {
    try {
      setDetail(await api.session(id));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  // Refreshed even when refused: a 409 means it already resumed, and only a running job is followed.
  const resume = async (attendees?: number) => {
    try {
      await api.resume(id, attendees);
    } finally {
      await refresh();
    }
  };

  const jobState = detail?.session.job_state;
  const spaceId = detail?.session.space_id;
  // The version shown: it changes when a rerun completes, or when another one is shown.
  const attributeRun = detail?.version ?? null;
  const busy = jobState === "queued" || jobState === "running";
  // Processed while the page was open (ADR 0096): the processing stays until its review is
  // read, then goes, and the review takes its place in the page's own fade (.cl-review >
  // .cl-review__columns). No skeleton between, no moment of the voices.
  const [finishing, setFinishing] = useState(false);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      setFinishing(false);
      return;
    }
    if (!wasBusy.current || jobState !== "done") return;
    wasBusy.current = false;
    setFinishing(true);
  }, [busy, jobState]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A new version of the sound heard (never a null): reloaded where it was.
  const nextHeard = detail?.heard_version ?? null;
  /** In the address: the version known, or the one just read (the first load has it). */
  const shownHeard = heardVersion ?? nextHeard;
  useEffect(() => {
    const next = nextHeardVersion(heardVersion, nextHeard);
    if (next.version === heardVersion) return;
    if (next.reload) pb.beforeSwap();
    setHeardVersion(next.version);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a new version only
  }, [nextHeard]);
  // Back on the page (the Mac woken, the window in front again): read again, once, so that
  // a file replaced meanwhile is known. Never polled outside a processing (reading the
  // version may prepare the listening mix again).
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, [refresh]);

  // Follow the processing while it runs; nothing to poll once it is over.
  useEffect(() => {
    if (jobState !== "queued" && jobState !== "running") return;
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(timer);
  }, [jobState, refresh]);
  // Out of « en cours » (stopped from the menu, which hands back the session alone): read
  // once more, so that its stages show how they ended, not as at the last poll.
  const lastJobState = useRef(jobState);
  useEffect(() => {
    const was = lastJobState.current;
    lastJobState.current = jobState;
    if ((was === "queued" || was === "running") && jobState !== was) void refresh();
  }, [jobState, refresh]);

  // The version on screen. A new one (a rerun completed, another shown) is read once no
  // line is being typed into: never pulled from under the cursor. A correction typed for
  // the former one is refused by the service, and its text given back (`refused`).
  const viewRun = view?.run_id ?? null;
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!attributeRun || typing || viewRun === attributeRun) return;
    api.transcript(id).then(
      (t) => {
        setView(t);
        setTranscriptError(null);
      },
      (e: Error) => setTranscriptError(e.message),
    );
  }, [id, attributeRun, typing, viewRun]);
  useEffect(() => {
    if (finishing && finishingOver(attributeRun, viewRun, transcriptError))
      setFinishing(false);
  }, [finishing, viewRun, attributeRun, transcriptError]);

  // Another version has other lines: what pointed at them no longer does.
  const shownRun = useRef<string | null>(null);
  useEffect(() => {
    if (shownRun.current !== null && shownRun.current !== viewRun) {
      setFolded(new Set());
      setSelected(new Set());
    }
    shownRun.current = viewRun;
  }, [viewRun]);

  // The chapters: detected after the processing (or asked again), followed while they are.
  const loadPhases = useCallback(async () => {
    try {
      setPhasesStatus(await api.phases(id));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    if (attributeRun) void loadPhases();
  }, [attributeRun, loadPhases]);
  const phasesWaiting =
    phasesStatus?.state === "queued" || phasesStatus?.state === "running";
  // Over: the transcript gets its chapters, read once no line is being typed into.
  const [chaptersDue, setChaptersDue] = useState(false);
  useEffect(() => {
    if (!phasesWaiting) return;
    const timer = window.setInterval(() => void loadPhases(), 3000);
    return () => {
      window.clearInterval(timer);
      setChaptersDue(true);
    };
  }, [phasesWaiting, loadPhases]);
  useEffect(() => {
    if (!chaptersDue || typing) return;
    setChaptersDue(false);
    api
      .transcript(id)
      .then(setView, (e: Error) => setTranscriptError(e.message));
  }, [chaptersDue, typing, id]);

  // The title is proposed on demand, from the chapters (ADR 0026): asked, then followed
  // until it is there. A failure says why, next to the title.
  const [titleState, setTitleState] = useState<"waiting" | string | null>(null);
  const titleBefore = useRef<string | null>(null);
  const askTitle = () => {
    titleBefore.current = detail?.session.title ?? null;
    setTitleState("waiting");
    api
      .requestGeneration(id, "titre", null)
      .catch((e: Error) => setTitleState(e.message));
  };
  useEffect(() => {
    if (titleState !== "waiting") return;
    const timer = window.setInterval(() => {
      api.generations(id).then(
        (g) => {
          const job = g.pending.find((p) => p.action_ref === "titre");
          if (job?.state === "failed")
            setTitleState(
              `Pas de titre proposé : ${job.error ?? "erreur inconnue"}`,
            );
          else if (!job) {
            api.session(id).then(
              (d) => {
                setDetail(d);
                // « Séance sans contenu » is never written as a title: said, not silent.
                setTitleState(
                  d.session.title === titleBefore.current
                    ? "Pas de nouveau titre : le modèle n'a rien trouvé de substantiel, ou a proposé le même."
                    : null,
                );
              },
              (e: Error) => setTitleState(e.message),
            );
          }
        },
        (e: Error) => setTitleState(e.message),
      );
    }, 2000);
    return () => window.clearInterval(timer);
  }, [titleState, id]);

  const loadPeople = useCallback(async () => {
    if (spaceId != null) setPeople(await api.people(spaceId));
  }, [spaceId]);
  useEffect(() => {
    void loadPeople().catch((e: Error) => setError(e.message));
  }, [loadPeople]);

  // The chapters being written (ADR 0061): shown in place of the ones in force, as the
  // detection finds them; never changed until they are set.
  const provisional =
    phasesStatus?.state === "running" &&
    (phasesStatus.provisional?.length ?? 0) > 0;
  const read = useMemo(
    () =>
      view && provisional
        ? { ...view, phases: phasesStatus!.provisional! }
        : view,
    [view, provisional, phasesStatus],
  );
  // During playback, the chapter being heard stays open, even folded (art direction).
  const unfolded = useMemo(() => (read ? buildModel(read) : null), [read]);
  const heard = unfolded && pb.playing ? turnAt(unfolded, pb.time) : null;
  const heardChapter =
    read && heard
      ? (phaseOf(read.phases, heard.turn.index)?.turn ?? null)
      : null;
  const model = useMemo(() => {
    if (!read) return null;
    // Chapters being written cannot be unfolded (their heading is read only): all open.
    const shut = provisional
      ? new Set<number>()
      : new Set([...folded].filter((t) => t !== heardChapter));
    return shut.size ? buildModel(read, shut) : unfolded;
  }, [read, folded, heardChapter, unfolded, provisional]);
  // One voice shown only (its lines, the others folded): where it speaks is marked on the
  // player bar.
  const [focus, setFocus] = useState<string | null>(null);
  const shown = useMemo(
    () => (focus && unfolded ? focusModel(unfolded, focus) : model),
    [focus, unfolded, model],
  );
  const focused = focus
    ? (unfolded?.speakers.find((s) => s.label === focus) ?? null)
    : null;
  // The voice merged into another one: back to all of them.
  useEffect(() => {
    if (focus && unfolded && !focused) setFocus(null);
  }, [focus, unfolded, focused]);
  const marked = focus;
  const marks = useMemo(
    () => (marked && unfolded ? speakerMarks(unfolded, marked) : []),
    [marked, unfolded],
  );
  const markInk = marked
    ? unfolded?.speakers.find((s) => s.label === marked)
    : undefined;
  const currentRow = shown ? turnAt(shown, pb.time) : null;

  // Opened at a passage (a search hit): the player goes there, without playing, and the
  // line comes to the centre. Once the audio knows its length, so that the time holds.
  const sought = useRef<number | null>(null);
  useEffect(() => {
    if (at == null || !model || sought.current === at) return;
    const audio = pb.audioRef.current;
    const go = () => {
      sought.current = at;
      pb.seek(at, false);
    };
    if (!audio || audio.readyState >= 1) {
      go();
      return;
    }
    audio.addEventListener("loadedmetadata", go, { once: true });
    return () => audio.removeEventListener("loadedmetadata", go);
  }, [at, model, pb]);
  const current = currentRow
    ? { row: currentRow, word: wordAt(currentRow, pb.time) }
    : null;

  /** A correction refused. Meant for a version no longer shown (409): nothing was
   *  written; the page reads the version now shown, and a typed text is given back. */
  const refused = useCallback(
    (e: unknown, typed?: string) => {
      const error = e as Error;
      if (error instanceof ServiceError && error.status === 409) {
        setEditingTurn(null);
        setTyping(false);
        setEditError(
          `${error.message}${typed ? ` Votre texte, à reprendre : « ${typed} »` : ""}`,
        );
        void refresh();
        return;
      }
      setEditError(error.message);
    },
    [refresh],
  );

  const correct = useCallback(
    async (correction: EditRequest) => {
      if (!viewRun) return;
      if (provisional && changesChapters(correction)) {
        setEditError(
          "Les chapitres s'écrivent encore : ils se modifient une fois fixés.",
        );
        return;
      }
      try {
        const next = await api.addEdit(id, correction, viewRun);
        setView(next);
        setEditError(null);
        if (correction.kind === "assign_speaker" || correction.kind === "assign_speakers")
          setNamedHere(true);
        // Naming a voice after a person who already has one merges them: said on screen.
        const last = next.edits.at(-1);
        if (
          correction.kind === "assign_speaker" &&
          last?.kind === "merge_speakers"
        )
          setNotice(`${last.description}. Cmd-Z pour annuler.`);
      } catch (e) {
        refused(
          e,
          correction.kind === "edit_text"
            ? correction.text
            : correction.kind === "set_phase"
              ? (correction.title ?? undefined)
              : undefined,
        );
        throw e;
      }
    },
    [id, viewRun, refused, provisional],
  );

  /** No / yes to a voice recognised (ADR 0057): yes names it (a merge when that person
   *  already has a voice), no is kept so the same question does not come back. */
  const answerVoice = useCallback(
    (voice: Speaker, yes: boolean) => {
      const person = voice.proposal?.person_id;
      if (!voice.label || person == null) return;
      setAnswering(true);
      void correct(
        yes
          ? { kind: "assign_speaker", speaker: voice.label, person_id: person }
          : { kind: "reject_voice_match", speaker: voice.label, person_id: person },
      )
        .catch(() => undefined)
        .finally(() => setAnswering(false));
    },
    [correct],
  );

  // Corrections not carried over to the version shown (ADR 0097): each one is taken back
  // or left at its passage, one after the other.
  const [asking, setAsking] = useState<number | null>(null);
  useEffect(() => setAsking(null), [viewRun]);
  const notCarried = view?.carryover?.not_carried;
  const toRedo = useMemo(() => redoByLine(notCarried ?? []), [notCarried]);
  const goToRedo = useCallback(
    (item: NotCarried, at: CorrectedView) => {
      setCorrectionsOpen(false);
      // Not taken back at its passage (a voice, a chapter): listed in « Versions ».
      if (!atPassage(item)) {
        setAsking(null);
        openVersions("non-reportees");
        return;
      }
      setAsking(item.edit_id);
      // On the line covering its passage, or at the place of a line the version lacks.
      const start =
        item.turn == null
          ? item.at_s
          : at.turns.find((t) => t.index === item.turn)?.start;
      // Its chapter opens, if folded: a place sits in the chapter of the line before it.
      const line =
        item.turn ??
        at.turns.findLast((t) => t.start != null && t.start <= item.at_s!)?.index;
      const chapter = line == null ? null : phaseOf(at.phases, line);
      if (chapter)
        setFolded((before) => {
          if (!before.has(chapter.turn)) return before;
          const next = new Set(before);
          next.delete(chapter.turn);
          return next;
        });
      // shortcut: brought into view by the player; an audio deleted since does not scroll.
      if (start != null) pb.seek(start, false);
    },
    // openVersions only sets state: left out, it would change at each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pb],
  );
  const answer = useCallback(
    async (editId: number, putBack: boolean | null) => {
      if (putBack === null || !viewRun) {
        setAsking(null);
        return;
      }
      try {
        const next = await (putBack ? api.putBack : api.dismissCarry)(
          id,
          editId,
          viewRun,
        );
        setView(next);
        setEditError(null);
        const following = next.carryover?.not_carried.find(atPassage);
        if (following) goToRedo(following, next);
        else setAsking(null);
      } catch (e) {
        setAsking(null);
        refused(e);
      }
    },
    [id, viewRun, refused, goToRedo],
  );

  const theatre =
    spaces.find((s) => s.id === detail?.session.space_id)?.theatre ?? false;
  const editing: Editing = useMemo(
    () => ({
      people,
      correct,
      addGuest: async (name: string) => {
        const guest = await api.addPerson(spaceId!, { name, kind: "guest" });
        await loadPeople();
        return guest;
      },
      resetText: async (turn: number) => {
        if (!viewRun) return;
        try {
          setView(await api.resetText(id, turn, viewRun));
          setEditError(null);
        } catch (e) {
          refused(e);
          throw e;
        }
      },
      editingTurn,
      setEditingTurn,
      nameVoice: (label: string) => nameVoiceRef.current(label),
      answerVoice,
      theatre,
      selected,
      toggleSelected: (turn: number, extend: boolean) => {
        if (guide) return; // naming, guided: no selection (its bar would be hidden)
        const order = shown
          ? shown.rows.flatMap((r) => (r.kind === "turn" ? [r.turn.index] : []))
          : [];
        setSelected((before) =>
          toggleSelection(before, order, turn, extend ? lastSelected : null),
        );
        setLastSelected(turn);
      },
      setTyping,
      chaptersProvisional: provisional,
      toRedo,
      asking,
      ask: setAsking,
      answer,
      showSpeaker: (label: string) => setFocus(label),
      toggleFolded: (turn: number) =>
        setFolded((before) => {
          const next = new Set(before);
          if (!next.delete(turn)) next.add(turn);
          return next;
        }),
    }),
    [
      people,
      correct,
      spaceId,
      loadPeople,
      id,
      editingTurn,
      selected,
      lastSelected,
      shown,
      viewRun,
      refused,
      provisional,
      guide,
      theatre,
      toRedo,
      asking,
      answer,
      answerVoice,
    ],
  );

  /** Cmd-Z undoes the last correction still in force; Cmd-Shift-Z redoes the last one
   *  undone. Both go through the journal: nothing is erased (P5). */
  const history = useCallback(
    async (redo: boolean) => {
      const edits = view?.edits ?? [];
      if (!viewRun) return;
      try {
        if (redo) {
          const target = edits
            .filter((e) => e.reverted && !e.redone && e.undone_by != null)
            .sort((a, b) => (b.undone_by ?? 0) - (a.undone_by ?? 0))[0];
          if (!target) return setNotice("Rien à rétablir.");
          setView(await api.redo(id, target.id, viewRun));
          setNotice(`Rétabli : ${editLabel(target, edits)}`);
        } else {
          const target = edits
            .filter((e) => !e.reverted)
            .sort((a, b) => b.id - a.id)[0];
          if (!target) return setNotice("Rien à annuler.");
          setView(await api.undo(id, target.id, viewRun));
          setNotice(`Annulé : ${editLabel(target, edits)}`);
        }
        setEditError(null);
      } catch (e) {
        refused(e);
      }
    },
    [id, view, viewRun, refused],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // N names the voice of the line being heard, E puts the cursor in its text, C starts a
  // chapter there; Cmd-Z and
  // Cmd-Shift-Z undo and redo corrections (inside a line being typed into, they undo the
  // typing, as anywhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if ((e.metaKey || e.ctrlKey) && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        void history(e.shiftKey);
        return;
      }
      // The other keys are « Qui parle ? »'s while it is open.
      if (guide) return;
      // Escape: back to all the voices (a name being typed handles its own Escape).
      if (e.key === "Escape" && focus) {
        e.preventDefault();
        setFocus(null);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || !currentRow) return;
      if (reading !== "transcript") return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        if (currentRow.speaker.label) nameVoiceRef.current(currentRow.speaker.label);
      } else if (e.key === "e" || e.key === "E") {
        e.preventDefault();
        setEditingTurn(currentRow.turn.index);
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        void correct({ kind: "set_phase", turn: currentRow.turn.index }).catch(
          () => undefined,
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [currentRow, history, correct, focus, reading, guide]);

  // ⌘F searches the reading open (the top bar searches every session); the transcript's
  // lines are searched whole, even those not drawn, and replaced by correcting their text.
  const [finding, setFinding] = useState(0);
  const [revealed, setRevealed] = useState<{ key: string } | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "f" && !guide) {
        e.preventDefault();
        setFinding((n) => n + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [guide]);
  // The lines, and those put back (ADR 0097): searched, never replaced (not corrected).
  const lines = useMemo(
    () => [
      ...(read?.turns ?? []).map((t) => ({ key: String(t.index), text: t.words.map((w) => w.text).join(" ") })),
      ...(read?.restored ?? []).map((r) => ({ key: `r${r.edit_id}`, text: r.text })),
    ],
    [read],
  );
  const revealLine = useCallback(
    (key: string) => {
      const restored = key.startsWith("r") ? read?.restored?.find((r) => `r${r.edit_id}` === key) : undefined;
      const turn = restored ? restored.after : Number(key);
      const chapter = read && turn != null ? phaseOf(read.phases, turn) : null;
      if (chapter)
        setFolded((before) => {
          if (!before.has(chapter.turn)) return before;
          const next = new Set(before);
          next.delete(chapter.turn);
          return next;
        });
      // Shown with one voice only: back to all, so that the line found is there.
      const speaker = restored ? restored.speaker : read?.turns.find((t) => t.index === turn)?.speaker;
      if (focus && speaker !== focus) setFocus(null);
      setRevealed({ key });
    },
    [read, focus],
  );
  const revealBlock = useCallback((key: string) => {
    summaryRef.current
      ?.querySelector(`[data-find-key="${key}"]`)
      ?.scrollIntoView({ block: "center" });
  }, []);
  const replaceLines = useCallback(
    (changed: { key: string; text: string }[]) =>
      correct({ kind: "edit_texts", lines: changed.map((c) => ({ turn: Number(c.key), text: c.text })) }),
    [correct],
  );
  const replaceLine = useCallback(
    (key: string, text: string) => correct({ kind: "edit_text", turn: Number(key), text }),
    [correct],
  );

  const session = detail?.session;
  const title = session
    ? (session.title ??
      `Séance du ${formatDate(session.recorded_at).toLowerCase()}`)
    : "";
  const present = session
    ? session.attendee_ids.length + (session.unnamed_attendees ?? 0)
    : 0;

  const voices = unfolded?.speakers.filter((s) => s.label !== null) ?? [];
  const toName = useMemo(
    () => (unfolded ? voicesToName(unfolded) : []),
    [unfolded],
  );
  // A batch (« Tout remplacer ») counts once, as it is listed and undone.
  const liveEdits = listedEdits(view?.edits ?? []).filter((e) => !e.reverted).length;
  // Two voices named after the same person (the engine split one person, P3): offered a
  // merge, never done alone.
  const twins: [Speaker, Speaker][] = voices.flatMap((v, i) => {
    if (v.person_id == null || v.character) return [];
    const first = voices
      .slice(0, i)
      .find((o) => o.person_id === v.person_id && !o.character);
    return first ? [[first, v] as [Speaker, Speaker]] : [];
  });

  // The voices recognised (ADR 0057): asked in the header, in the pile and on their lines,
  // never named without a yes (P3).
  const asked = recognised(voices, people);
  const together = askedTogether(asked);
  // The header asks one voice when it cannot ask several together.
  const askOne = together.length < 2 ? (together[0] ?? asked[0]) : null;
  // Offered once per space, after a naming, not while « Qui parle ? » is open.
  const sessionSpace = spaces.find((s) => s.id === spaceId);
  const offerSpace = offerDue(sessionSpace, namedHere, !!guide, voices) ? sessionSpace : null;
  // « Oui » names them in one batch: all written or none, one Cmd-Z (ADR 0103).
  const confirmAll = () => {
    setAnswering(true);
    return correct({
      kind: "assign_speakers",
      voices: together.map(({ voice, person }) => ({ speaker: voice.label!, person_id: person.id })),
    }).finally(() => setAnswering(false));
  };

  // « Qui parle ? » goes on to the next voice once one is named (or merged).
  const guided = guide
    ? (unfolded?.speakers.find((s) => s.label === guide.label) ?? null)
    : null;
  /** The voice to name at a place among those to name (the first, past the last). */
  const goTo = (voice: Speaker | undefined) =>
    setGuide(
      voice?.label
        ? { label: voice.label, name: voice.name, at: Math.max(0, toName.indexOf(voice)) }
        : null,
    );
  useEffect(() => {
    if (!guide || !unfolded || (guided && guided.name === guide.name)) return;
    // Named (or merged): gone from the list, the next one takes its place.
    goTo(toName[guide.at] ?? toName[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a name given
  }, [guide, guided, toName, unfolded]);
  nameVoiceRef.current = (label) => {
    setReading("transcript");
    // The selection's bar would be under « Qui parle ? »; a voice shown alone stays so.
    setSelected(new Set());
    goTo(unfolded?.speakers.find((s) => s.label === label));
  };

  const audioGone = session?.audio.state === "removed";
  const audioText = session ? audioLine(session.audio) : null;
  const extra = detail ? extraTracks(detail.other_sources, detail.mix) : null;
  const sessionChanged = (next: Session) =>
    setDetail((d) => (d ? { ...d, session: next } : d));
  const audioAction = (action: () => Promise<Session>) => () =>
    action().then(sessionChanged, (e: Error) => setMenuError(e.message));

  const loading =
    !error &&
    (!detail ||
      (attributeRun !== null && !view && !transcriptError && !finishing));

  return (
    <div className="cl-review" data-audio-gone={audioGone || undefined}>
      {/* Floats over the page's top right (ADR 0060: one reading at a time, searched). */}
      {finding > 0 && !guide && (
        <FindBar
          key={reading}
          request={finding}
          root={reading === "transcript" ? mainRef : summaryRef}
          pieces={reading === "transcript" ? lines : undefined}
          placeholder={reading === "transcript" ? "Chercher dans la transcription" : "Chercher dans le résumé"}
          reveal={reading === "transcript" ? revealLine : revealBlock}
          replace={reading === "transcript" ? replaceLine : undefined}
          replaceMany={reading === "transcript" ? replaceLines : undefined}
          onUndo={(redo) => void history(redo)}
          onClose={() => setFinding(0)}
        />
      )}
      {/* Once the audio is deleted there is nothing to load (spec §7.10). */}
      <audio
        ref={pb.audioRef}
        src={
          // Once the session is read: its version is in the address from the first load.
          audioGone || !detail
            ? undefined
            : `${api.audioUrl(id)}${shownHeard ? `?v=${encodeURIComponent(shownHeard)}` : ""}`
        }
        preload="metadata"
        // A file that cannot be read any more: the session is read again, a new version
        // of its sound reloads it.
        onError={() => void refresh()}
      />
      <LanguageDownloadDialog
        language={toDownload}
        after="La séance l'attend : son traitement partira dès que le modèle sera là, sans bloquer les autres."
        onClose={() => setToDownload(null)}
        onStarted={(started) => {
          void reloadLanguages();
          // Picked above the title: the session takes it now that its download is started
          // (a session already waiting for it is in it).
          const chosen = toDownload;
          if (chosen && started > 0 && session && chosen.language !== session.language)
            void api.setSessionLanguage(id, chosen.language).then(
              () => refresh(),
              (e: Error) => setError(e.message),
            );
          else void refresh();
        }}
      />
      {/* Read, not yet shown: the session, or the version it has. Its shapes meanwhile, then
          the page at once: nothing comes in pieces (the steps, then the transcript). */}
      {loading ? (
        <ReviewSkeleton />
      ) : (
        <>
          <header
            className="cl-review__header"
            inert={guide ? true : undefined}
          >
            <div className="cl-review__top">
              {session ? (
                <ProjectCrumb
                  session={session}
                  projects={projects}
                  onMoved={(next) => {
                    sessionChanged(next);
                    libraryChanged();
                  }}
                  onError={setMenuError}
                />
              ) : (
                <span />
              )}
              {/* Asked below while it waits for who was there: not twice. */}
              {session && languages && !session.processing_starts_at && (
                <SessionLanguage
                  session={session}
                  languages={languages}
                  onChanged={sessionChanged}
                  onRedo={(code) => {
                    setRerunFrom("transcribe");
                    setRerunLanguage(code);
                    setRerunOpen(true);
                  }}
                  onDownload={setToDownload}
                  onError={setMenuError}
                />
              )}
              {session && view && (
                <ExportButton
                  sessionId={id}
                  summaryId={shownSummary}
                  onError={setMenuError}
                />
              )}
              {session && (
                <SessionMenu
                  request={menuRequest}
                  onRequestRead={menuRequestRead}
                  onVersions={() => openVersions()}
                  onRerun={() => {
                    setRerunFrom("all");
                    setRerunLanguage(null);
                    setRerunOpen(true);
                  }}
                  session={session}
                  onChanged={sessionChanged}
                  onError={setMenuError}
                  onIncomplete={setIncomplete}
                  onDone={setNotice}
                />
              )}
            </div>
            {session && (
              <div>
                <EditableTitle
                  title={title}
                  onSave={async (value) => {
                    await api.renameSession(id, value);
                    await refresh();
                    libraryChanged();
                  }}
                />
                <Text color="secondary">
                  {formatDate(session.recorded_at)} ·{" "}
                  {formatDuration(session.duration_s)} ·{" "}
                <Popover
                  isOpen={attendeesOpen}
                  onOpenChange={setAttendeesOpen}
                  label="Présents"
                  width={300}
                  content={
                    <div className="cl-pop">
                      <Attendees
                        session={session}
                        people={people}
                        onSave={async (ids, unnamed) => {
                          await api.setAttendees(id, ids, unnamed);
                          await refresh();
                        }}
                      />
                      {(() => {
                        const said = attendeesNotTaken(session);
                        return (
                          said && (
                            <div className="cl-pop__aside">
                              <Text type="supporting">{said.text}</Text>
                              {said.rerun && (
                                <div>
                                  <Button
                                    label="Refaire les voix…"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setAttendeesOpen(false);
                                      setRerunFrom("diarize");
                                      setRerunLanguage(null);
                                      setRerunOpen(true);
                                    }}
                                  />
                                </div>
                              )}
                            </div>
                          )
                        );
                      })()}
                    </div>
                  }
                >
                  <button type="button" className="cl-crumbbtn">
                    {present
                      ? plural(present, "présent", "présents")
                      : "Présents"}
                    <ChevronDown size={13} strokeWidth={1.75} aria-hidden />
                  </button>
                </Popover>


                  {extra && <span title={extra.title}>{extra.text}</span>}
                  {audioText && (
                    <>
                      {" · "}
                      <span
                        data-announced={
                          session.audio.state === "announced" || undefined
                        }
                        className="cl-audio-note"
                      >
                        {audioText}
                      </span>
                      {session.audio.state === "announced" && (
                        <>
                          {" · "}
                          <button
                            type="button"
                            className="cl-linkbtn"
                            onClick={audioAction(() => api.keepAudio(id, true))}
                          >
                            Garder l'audio
                          </button>
                          {" · "}
                          <button
                            type="button"
                            className="cl-linkbtn"
                            onClick={audioAction(() => api.extendAudio(id))}
                          >
                            Prolonger
                          </button>
                        </>
                      )}
                    </>
                  )}
                  {!session.title_edited && attributeRun && (
                    <>
                      {" · "}
                      {titleState === "waiting" ? (
                        <span>titre en préparation…</span>
                      ) : (
                        <button
                          type="button"
                          className="cl-linkbtn"
                          onClick={askTitle}
                        >
                          {session.title
                            ? "Proposer un autre titre"
                            : "Proposer un titre"}
                        </button>
                      )}
                    </>
                  )}
                </Text>
                {titleState && titleState !== "waiting" && (
                  <p className="cl-title__error">{titleState}</p>
                )}
              </div>
            )}
            {session && voices.length > 0 && (
              // The voices as one pile (ADR 0090): a click lists them; one without a name
              // opens « Qui parle ? », a named one shows its lines only.
              <div className="cl-voices" aria-label="Participants">
                <VoicesMenu
                  voices={voices}
                  toName={toName}
                  people={people}
                  twins={twins}
                  tip="Nommer les voix"
                  onPick={(v) => {
                    if (!v.label) return;
                    if (!v.named) nameVoiceRef.current(v.label);
                    else {
                      setReading("transcript");
                      setFocus(v.label);
                    }
                  }}
                  onMerge={([a, b]) =>
                    void correct({
                      kind: "merge_speakers",
                      source: b.label!,
                      target: a.label!,
                    }).catch(() => undefined)
                  }
                  open={voicesOpen}
                  onOpenChange={setVoicesOpen}
                  onAnswer={answerVoice}
                  answering={answering}
                />
                {askOne && (
                  <span className="cl-voices__ask">
                    <span className="cl-voices__question">
                      {askOne.merge
                        ? `C'est aussi ${askOne.person.name} ?`
                        : `C'est ${askOne.person.name} ?`}
                    </span>
                    <Badge label="Bêta" />
                    <YesNo
                      name={askOne.person.name}
                      merge={askOne.merge}
                      disabled={answering}
                      onAnswer={(yes) => answerVoice(askOne.voice, yes)}
                    />
                  </span>
                )}
                {together.length > 1 && (
                  <span className="cl-voices__ask">
                    <span className="cl-voices__question">
                      {whoAsk(together.map((r) => r.person.name))}
                    </span>
                    <Badge label="Bêta" />
                    <Button
                      size="sm"
                      label="Une par une"
                      clickAction={() => setVoicesOpen(true)}
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Check size={15} strokeWidth={2.25} />}
                      label="Oui"
                      tooltip="Ces voix prennent ces noms"
                      isDisabled={answering}
                      clickAction={() => confirmAll().catch(() => undefined)}
                    />
                  </span>
                )}
                {view?.voices_problem && (
                  <span className="cl-voices__problem">
                    {view.voices_problem}
                  </span>
                )}
              </div>
            )}
            {session && view && (
              <PhaseStrip
                view={read ?? view}
                provisional={provisional}
                duration={session.duration_s ?? 0}
                time={pb.time}
                status={phasesStatus}
                dev={dev}
                showKind={theatre}
                onSeek={pb.seek}
                onDetect={() => {
                  api
                    .detectPhases(id)
                    .then(setPhasesStatus, (e: Error) => setError(e.message));
                }}
              />
            )}
            {session && model && view && (
              <div className="cl-review__views">
                <div className="cl-seg" role="tablist" aria-label="Lire">
                  {(
                    [
                      ["transcript", "Transcription"],
                      ["summary", "Résumé"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="tab"
                      aria-selected={reading === value}
                      onClick={() => setReading(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="cl-review__viewtools">
                  {reading === "transcript" && (
                    <CarryoverMark
                      view={view}
                      onGo={(item) => goToRedo(item, view)}
                    />
                  )}
                  {reading === "transcript" &&
                    (view.edits.length > 0 || toRedoList(view).length > 0) && (
                    <Popover
                      isOpen={correctionsOpen}
                      onOpenChange={setCorrectionsOpen}
                      label="Corrections"
                      width={400}
                      content={
                        <div className="cl-pop">
                          <CorrectionsHistory
                            edits={view.edits}
                            toRedo={toRedoList(view)}
                            onGo={(item) => goToRedo(item, view)}
                            onUndo={async (editId) => {
                              try {
                                setView(
                                  await api.undo(id, editId, view.run_id),
                                );
                              } catch (e) {
                                refused(e);
                              }
                            }}
                            onRedo={async (editId) => {
                              try {
                                setView(
                                  await api.redo(id, editId, view.run_id),
                                );
                              } catch (e) {
                                refused(e);
                              }
                            }}
                          />
                        </div>
                      }
                    >
                      <button type="button" className="cl-crumbbtn">
                        {liveEdits
                          ? plural(liveEdits, "correction", "corrections")
                          : "Corrections"}
                        <ChevronDown size={13} strokeWidth={1.75} aria-hidden />
                      </button>
                    </Popover>
                  )}
                </span>
              </div>
            )}
          </header>

          {error && (
            <div className="cl-review__notice">
              <Banner
                status="error"
                title="Séance illisible"
                description={error}
              />
            </div>
          )}
          {incomplete && (
            <div className="cl-review__notice">
              <Banner
                status="warning"
                title="Suppression incomplète"
                description={incomplete}
                isDismissable
                onDismiss={() => setIncomplete(null)}
              />
            </div>
          )}
          {menuError && (
            <div className="cl-review__notice">
              <Banner
                status="error"
                title="Refusé"
                description={menuError}
                isDismissable
                onDismiss={() => setMenuError(null)}
              />
            </div>
          )}
          {detail && !model && (
            <ProcessingPanel
              detail={detail}
              finishing={finishing}
              people={people}
              stopProblem={stopProblem}
              onAskStop={() => setMenuRequest("stop")}
              onAskDelete={() => setMenuRequest("session")}
              spaceName={sessionSpace?.name ?? "l'espace"}
              onPeopleChanged={loadPeople}
              onLaunch={async () => {
                await api.launch(id);
                await refresh();
              }}
              transcriptError={transcriptError}
              onResume={resume}
              onProcess={async () => {
                await api.processSession(id);
                await refresh();
              }}
              onShowProvenance={setProvenanceOf}
              languages={languages}
              onSessionChanged={sessionChanged}
              onDownload={setToDownload}
              onLanguagesChanged={() => void reloadLanguages()}
              onUpdateEngine={onUpdateEngine}
            />
          )}
          {detail && model && view && session && (
            <>
              <div
                className="cl-review__columns"
                inert={guide ? true : undefined}
              >
                {/* Said in both readings: what was refused or not carried over, and what an
                    undo did, never hidden in the one not shown (P8). */}
                <div className="cl-review__shared">
                  {editError && (
                    <div className="cl-review__notice">
                      <Banner
                        status="error"
                        title="Correction refusée"
                        description={editError}
                        isDismissable
                        onDismiss={() => setEditError(null)}
                      />
                    </div>
                  )}
                  <RerunNotices
                    detail={detail}
                    onResume={resume}
                    onAskStop={() => setMenuRequest("stop")}
                  />
                </div>
                <div
                  ref={mainRef}
                  className="cl-review__main"
                  hidden={reading !== "transcript"}
                >
                  {focused && shown && (
                    <SpeakerFocusBar
                      speaker={focused}
                      shown={shown}
                      pb={pb}
                      current={currentRow}
                      onName={() => focused.label && nameVoiceRef.current(focused.label)}
                      onClose={() => setFocus(null)}
                    />
                  )}
                  <TranscriptView
                    model={shown!}
                    pb={pb}
                    current={current}
                    editing={editing}
                    reveal={revealed}
                  />
                  {selected.size > 0 && !guide && (
                    <div
                      className="cl-selection"
                      role="toolbar"
                      aria-label="Répliques sélectionnées"
                    >
                      <Text>
                        {plural(
                          selected.size,
                          "réplique sélectionnée",
                          "répliques sélectionnées",
                        )}
                      </Text>
                      <Popover
                        isOpen={giving}
                        onOpenChange={setGiving}
                        label="Donner les répliques à"
                        width={280}
                        content={
                          <GiveToPanel
                            voices={model.speakers}
                            except={null}
                            onGive={(target) => {
                              setGiving(false);
                              void correct({
                                kind: "reassign_turns",
                                turns: [...selected],
                                target,
                              }).then(
                                () => setSelected(new Set()),
                                () => undefined,
                              );
                            }}
                          />
                        }
                      >
                        <Button size="sm" variant="primary" label="Donner à…" />
                      </Popover>
                      <Button
                        size="sm"
                        variant="ghost"
                        label="Désélectionner"
                        onClick={() => setSelected(new Set())}
                      />
                    </div>
                  )}
                </div>
                {summaryDrawn && (
                  <div
                    ref={summaryRef}
                    className="cl-review__summary"
                    hidden={reading !== "summary"}
                  >
                    <div className="cl-measure">
                      <SummaryView
                        onShown={setShownSummary}
                        sessionId={id}
                        spaceId={session.space_id}
                        transcriptKey={liveEditsKey(view)}
                      />
                    </div>
                  </div>
                )}
                {notice && (
                  <div className="cl-notice" role="status">
                    {notice}
                  </div>
                )}
                <RerunDialog
                  isOpen={rerunOpen}
                  from={rerunFrom}
                  language={rerunLanguage}
                  sessionId={id}
                  duration={session.duration_s}
                  onClose={() => setRerunOpen(false)}
                  onAsked={async () => {
                    setRerunOpen(false);
                    await refresh();
                  }}
                />
                <Dialog
                  isOpen={versionsOpen}
                  onOpenChange={(open) => !open && setVersionsOpen(false)}
                  width={560}
                >
                  <DialogHeader
                    title="Versions"
                    onOpenChange={() => setVersionsOpen(false)}
                  />
                  <div className="cl-versions-dialog">
                    {dev && <KeyFigures view={view} model={model} dev={dev} />}
                    <VersionsSection
                      sessionId={id}
                      version={attributeRun}
                      busy={busy}
                      carryover={view.carryover}
                      duration={session.duration_s}
                      dev={dev}
                      onChanged={refresh}
                      onSeek={pb.seek}
                    />
                    {(dev ||
                      busy ||
                      detail.stages.some(
                        (s) =>
                          s.state === "failed" ||
                          s.state === "stalled" ||
                          s.folder_missing ||
                          s.provenance_unreadable ||
                          s.stale,
                      )) && (
                      <section>
                        <Heading level={3}>Traitement</Heading>
                        <StageList
                          stages={detail.stages}
                          onShowProvenance={setProvenanceOf}
                        />
                      </section>
                    )}
                    {dev && <SourceInfo detail={detail} />}
                  </div>
                </Dialog>
              </div>
              {/* Out of reach too while naming, guided. */}
              <div
                className="cl-review__player"
                inert={guide ? true : undefined}
              >
                {audioGone ? (
                  <div className="cl-player-gone" role="status">
                    <Text color="secondary">
                      L'audio de cette séance a été supprimé
                      {audioText
                        ? ` (${audioText.replace("audio supprimé ", "")})`
                        : ""}{" "}
                      : la lecture n'est plus possible. Le texte reste
                      modifiable.
                    </Text>
                  </div>
                ) : (
                  <PlayerBar
                    model={shown!}
                    pb={pb}
                    current={currentRow}
                    marks={marks}
                    markInk={markInk ? inkOf(markInk) : undefined}
                    keys={!guide}
                  />
                )}
              </div>
            </>
          )}
        </>
      )}
      {guide && guided && session && unfolded && view && (
        <WhoSpeaks
          speaker={guided}
          voices={unfolded.speakers.filter((s) => s.label !== null)}
          toName={toName}
          people={people}
          attendees={session.attendee_ids}
          spaceName={session.space_name}
          lines={voiceTurns(unfolded, guided.label!)}
          sessionId={id}
          duration={session.duration_s ?? pb.duration ?? 0}
          pb={pb}
          audioGone={audioGone}
          dev={dev}
          theatre={theatre}
          notice={notice}
          onGo={(label) =>
            goTo(unfolded.speakers.find((s) => s.label === label))
          }
          onSkip={() => {
            const at = toName.indexOf(guided);
            const next = toName[(at + 1) % toName.length];
            if (next && next !== guided) goTo(next);
          }}
          onClose={() => setGuide(null)}
          onCorrect={correct}
          onAddGuest={editing.addGuest}
          onPeopleChanged={loadPeople}
        />
      )}
      {offerSpace && (
        <VoicesOffer
          space={offerSpace}
          voices={voices.filter((v) => v.named && v.person_id != null && !v.character)}
          people={people}
        />
      )}
      <ProvenanceDialog
        sessionId={id}
        stage={provenanceOf}
        onClose={() => setProvenanceOf(null)}
      />
    </div>
  );
}

const SEEN_KEY = "coulisses.report-vu.";

function carryoverSeen(runId: string): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY + runId) === "1";
  } catch {
    return false; // storage blocked: the mark shows again, nothing is lost
  }
}

function markCarryoverSeen(runId: string): void {
  try {
    window.localStorage.setItem(SEEN_KEY + runId, "1");
  } catch {
    // Storage blocked: said again next time.
  }
}

/** What is left to take back from the previous version (ADR 0097), not left by the user. */
function toRedoList(view: CorrectedView): NotCarried[] {
  return view.carryover?.not_carried ?? [];
}

/** Before « N corrections », once a new version arrives (ADR 0097): all were kept, said
 *  for a while; or how many are left to take back, a button to the first, until none is. */
function CarryoverMark({
  view,
  onGo,
}: {
  view: CorrectedView;
  onGo: (item: NotCarried) => void;
}) {
  // All kept at arrival: said once per version, then it goes by itself (6 s) or at the
  // first scroll. Decided apart from the timers: run twice, the decision holds.
  const [kept, setKept] = useState<{ run: string; count: number } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const runId = view.run_id;
  const arrival = view.carryover;
  useEffect(() => {
    if (!arrival || arrival.not_carried.length || arrival.carried === 0) return;
    if (carryoverSeen(runId)) return;
    markCarryoverSeen(runId);
    setLeaving(false);
    setKept({ run: runId, count: arrival.carried });
    // Read once per version, at its arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);
  const showing = kept?.run === runId;
  useEffect(() => {
    if (!showing) return;
    let gone = 0;
    // Faded out in 400 ms, then gone (at once under reduced motion: no animation to end).
    const leave = () => {
      window.removeEventListener("scroll", leave, { capture: true });
      setLeaving(true);
      gone = window.setTimeout(() => setKept(null), 400);
    };
    const timer = window.setTimeout(leave, 6000);
    window.addEventListener("scroll", leave, { capture: true });
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(gone);
      window.removeEventListener("scroll", leave, { capture: true });
    };
  }, [showing]);
  const missing = toRedoList(view);
  // A live region present before its content, so that the arrival is said.
  return (
    <span role="status" className="cl-carry__live">
      {missing.length ? (
        <button
          type="button"
          className="cl-carry"
          data-todo
          onClick={() => onGo(missing.find(atPassage) ?? missing[0])}
        >
          <i>
            <Pencil size={10} strokeWidth={2.25} aria-hidden />
          </i>
          Nouvelle version ·{" "}
          {plural(missing.length, "correction à reprendre", "corrections à reprendre")}
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
        </button>
      ) : kept && showing ? (
        <span className="cl-carry" data-leaving={leaving || undefined}>
          <i>
            <Check size={11} strokeWidth={3} aria-hidden />
          </i>
          Nouvelle version ·{" "}
          {kept.count === 1 ? "votre correction y est" : `vos ${kept.count} corrections y sont`}
        </span>
      ) : null}
    </span>
  );
}

/** Above the transcript, while a stage is run again: the version shown stays until the new
 *  one is complete (in progress, or stopped with its error and « Reprendre »). What was
 *  carried over is said by the mark before the corrections (ADR 0097). */
function RerunNotices({
  detail,
  onResume,
  onAskStop,
}: {
  detail: SessionDetail;
  onResume: (attendees?: number) => Promise<void>;
  onAskStop: () => void;
}) {
  const dev = useDevMode();
  const [error, setError] = useState<string | null>(null);
  const { session, rerun } = detail;
  useEffect(() => setError(null), [session.job_state]);
  const notices: ReactNode[] = [];

  if (
    rerun &&
    (session.job_state === "queued" || session.job_state === "running")
  ) {
    // A rerun going as it should: said quietly, not as an alert.
    notices.push(
      <RerunRunning key="running" detail={detail} rerun={rerun} onStop={onAskStop} />,
    );
  }
  // The audio deleted since: the rerun cannot be resumed, nothing is offered (spec §7.10).
  if (
    rerun &&
    session.job_state === "failed" &&
    session.audio.state !== "removed"
  ) {
    const failed = detail.stages.find((s) => s.state === "failed");
    const why = dev
      ? (session.job_error ?? "Erreur inconnue")
      : failed
        ? `« ${failed.label} » : ${describeStageError(failed) ?? "échec"}`
        : (session.job_error ?? "Erreur inconnue");
    const found = Number(failed?.error_details?.found);
    const fewer =
      failed?.error_code === "too_few_speakers" &&
      Number.isFinite(found) &&
      found >= 1;
    const resume = async () => {
      try {
        await onResume(fewer ? found : undefined);
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      }
    };
    notices.push(
      <Banner
        key="failed"
        // Stopped by the user (ADR 0070): said apart from an error.
        status={session.processing_stopped ? "info" : "error"}
        title={
          session.processing_stopped
            ? `Relance de ${RERUN_NAME[rerun]} arrêtée`
            : `La relance de ${RERUN_NAME[rerun]} n'est pas allée au bout`
        }
        description={`${session.processing_stopped ? "Arrêtée à votre demande." : why.replace(/\.?$/, ".")} La version affichée n'a pas changé.${error ? ` ${error}` : ""}`}
        endContent={
          <Button
            size="sm"
            variant="primary"
            label={
              fewer
                ? `Reprendre avec ${plural(found, "présent", "présents")}`
                : "Reprendre"
            }
            clickAction={resume}
          />
        }
      />,
    );
  }
  if (!notices.length) return null;
  return <div className="cl-review__notice cl-review__notices">{notices}</div>;
}

function ProcessingPanel({
  detail,
  finishing,
  people,
  stopProblem,
  onAskStop,
  onAskDelete,
  spaceName,
  onPeopleChanged,
  onLaunch,
  transcriptError,
  onResume,
  onShowProvenance,
  onProcess,
  languages,
  onSessionChanged,
  onDownload,
  onLanguagesChanged,
  onUpdateEngine,
}: {
  detail: SessionDetail;
  onUpdateEngine: () => void;
  /** Just processed here, its review being read: the processing stays until it is. */
  finishing: boolean;
  people: Person[];
  /** What the stop of the recording said: under the discs (also said under the title). */
  stopProblem: string | null;
  /** The confirmations of « ⋯ »: stop the processing (ADR 0070), delete the session. */
  onAskStop: () => void;
  onAskDelete: () => void;
  spaceName: string;
  /** A guest added while an import waits for its people present (ADR 0069). */
  onPeopleChanged: () => Promise<void>;
  onLaunch: () => Promise<void>;
  transcriptError: string | null;
  onResume: (attendees?: number) => Promise<void>;
  onProcess: () => Promise<void>;
  onShowProvenance: (s: StageView) => void;
  /** The languages of the chain (ADR 0072); null while read. */
  languages: Language[] | null;
  onSessionChanged: (session: Session) => void;
  onDownload: (language: Language) => void;
  onLanguagesChanged: () => void;
}) {
  const { session } = detail;
  const [enginesError, setEnginesError] = useState<string | null>(null);
  const { engines } = useEngines(setEnginesError);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const chosen = (next: Session) => {
    setChoiceError(null);
    onSessionChanged(next);
  };
  const dev = useDevMode();
  const failed = session.job_state === "failed";
  const failedStage = detail.stages.find((s) => s.state === "failed");
  const failure = dev
    ? `${session.job_error ?? "Erreur inconnue"}.`
    : failedStage
      ? `« ${failedStage.label} » : ${describeStageError(failedStage) ?? "échec"}`
      : (session.job_error ?? "Erreur inconnue");
  const running =
    finishing ||
    session.job_state === "queued" ||
    session.job_state === "running";
  // Its engine is not on this Mac, the other is: never stuck (ADR 0100).
  const fallback =
    running &&
    session.processing_waits_for &&
    session.profile_editable &&
    engineOf(engines ?? [], session)?.state === "to_install"
      ? engines?.find((e) => e.ready)
      : undefined;
  // Its engine no longer processes until it is updated: the page is that, and who was there
  // is asked after.
  const updating = running && waitsForUpdate(session);
  const turning =
    running && !session.processing_waits_for && !session.processing_starts_at;
  const attributed = detail.stages.some(
    (s) => s.stage === "attribute" && s.state === "succeeded",
  );
  const tooFew = failedStage?.error_code === "too_few_speakers";
  const found = Number(failedStage?.error_details?.found);
  const [attendees, setAttendees] = useState<number | null>(null);
  const proposed =
    attendees ?? (Number.isFinite(found) && found >= 1 ? found : 1);
  const [resumeError, setResumeError] = useState<string | null>(null);
  // Said for the try it answers: gone once the job moves (resumed elsewhere, failed again).
  useEffect(() => setResumeError(null), [session.job_state]);
  // The audio deleted (by hand, or never processed and deleted): nothing can be resumed.
  const gone = session.audio.state === "removed";
  const resume = async (withAttendees?: number) => {
    setResumeError(null);
    try {
      await onResume(withAttendees);
    } catch (e) {
      setResumeError((e as Error).message);
    }
  };
  const expected = Number(failedStage?.error_details?.expected);
  const [choosing, setChoosing] = useState(false);
  // An error of the application, not of the recording: said in French, its detail in
  // developer mode (P8: shown, never hidden).
  const plain = failedStage
    ? describeStageError(failedStage)
    : "Une erreur de Coulisses a arrêté le traitement : ce n'est pas votre enregistrement. Reprenez ; si elle revient, son détail est en mode développeur.";
  return (
    <main className="cl-processing">
      {/* Under the discs while they turn; here when there are none (on battery, waiting
          for a language, stopped). */}
      {stopProblem && !turning && (
        <StopNote problem={stopProblem} />
      )}
      {enginesError && !engines && running && !turning && (
        <Banner
          status="warning"
          title="Les moteurs n'ont pas pu être lus"
          description={enginesError}
        />
      )}
      {choiceError && (
        <Banner
          status="error"
          title="Refusé"
          description={choiceError}
          isDismissable
          onDismiss={() => setChoiceError(null)}
        />
      )}
      {gone && (
        <Banner
          status="info"
          title="Audio supprimé"
          description="L'audio de cette séance a été supprimé avant la fin de son traitement : il n'y a plus rien à traiter. La séance peut être supprimée depuis le menu « … »."
        />
      )}
      {!gone && session.job_state === null && (
        <NotProcessed detail={detail} onProcess={onProcess} />
      )}
      {running && !updating && session.processing_starts_at && (
        <AttendeesAsk
          session={session}
          people={people}
          startsAt={session.processing_starts_at}
          spaceName={spaceName}
          onChanged={onSessionChanged}
          onPeopleChanged={onPeopleChanged}
          onLaunch={onLaunch}
        >
          <SessionChips
            session={session}
            languages={languages}
            engines={engines}
            intro="Le compte à rebours continue : changer la langue ne le relance pas."
            onChanged={chosen}
            onError={setChoiceError}
            onDownload={onDownload}
          />
        </AttendeesAsk>
      )}
      {running && !updating && session.processing_waits_for && (
        <LanguageWait
          session={session}
          wait={session.processing_waits_for}
          languages={languages}
          onChanged={onSessionChanged}
          onDownload={onDownload}
          onStopped={onLanguagesChanged}
        />
      )}
      {fallback && (
        <div className="cl-asking__actions">
          <Button
            label={`Traiter avec le moteur ${fallback.label.toLocaleLowerCase("fr")}`}
            clickAction={() =>
              api
                .setSessionEngine(session.id, fallback.profile)
                .then(chosen, (e: Error) => setChoiceError(e.message))
            }
          />
        </div>
      )}
      {updating && (
        <ProcessingOutline detail={detail} onStop={onAskStop} onUpdateEngine={onUpdateEngine} />
      )}
      {turning && (
        // Waiting for what this Mac lacks, or for who was there: the page is that, nothing
        // runs yet; stopping stays in « … ».
        <ProcessingOutline detail={detail} stopProblem={stopProblem} onStop={onAskStop} />
      )}
      {failed && !gone && session.processing_stopped && (
        <section className="cl-ask">
          <Heading level={3}>Traitement arrêté</Heading>
          <Text color="secondary">
            Arrêté à votre demande. Ce qui était fait est gardé : reprendre ne
            relance que le reste.
          </Text>
          <div className="cl-ask__actions">
            <Button
              label="Reprendre"
              variant="primary"
              clickAction={() => resume()}
            />
            <Button
              label="Supprimer la séance…"
              variant="ghost"
              onClick={onAskDelete}
            />
          </div>
        </section>
      )}

      {failed && !gone && tooFew && (
        // Fewer voices than people checked: a question, not a failure (ADR 0058). Voices
        // are never merged to reach the count (P3): going on looks for fewer.
        <section className="cl-ask">
          <Heading level={3}>
            {found >= 1
              ? Number.isFinite(expected) && expected > found
                ? `${plural(found, "voix entendue", "voix entendues")}, ${plural(expected, "présent coché", "présents cochés")}`
                : `${plural(found, "voix entendue", "voix entendues")} : moins que de présents cochés`
              : "Aucune voix entendue"}
          </Heading>
          <Text color="secondary">
            {found >= 1
              ? "Quelqu'un n'a peut-être pas parlé. Les voix ne sont jamais fusionnées pour atteindre le compte."
              : "Personne ne semble parler dans cet enregistrement : il n'y a pas de voix à séparer."}
          </Text>
          <div className="cl-ask__actions">
            {found >= 1 && (
              // What the engine heard, recommended: the people checked were one too many.
              <Button
                label={`Relancer avec ${plural(found, "présent", "présents")} (recommandé)`}
                variant="primary"
                clickAction={() => resume(found)}
              />
            )}
            <Button
              label="Choisir un autre nombre"
              variant={found >= 1 ? "secondary" : "primary"}
              onClick={() => setChoosing(!choosing)}
            />
          </div>
          {choosing && (
            <div className="cl-retry">
              <div style={{ width: 200 }}>
                <NumberInput
                  label="Nombre de présents"
                  description="Au moins autant de voix seront cherchées."
                  value={proposed}
                  onChange={(v) =>
                    setAttendees(
                      Number.isFinite(v) && v >= 1 ? Math.round(v) : null,
                    )
                  }
                />
              </div>
              <Button
                label={`Reprendre avec ${plural(proposed, "présent", "présents")}`}
                clickAction={() => resume(proposed)}
              />
            </div>
          )}
        </section>
      )}
      {failed && !gone && !tooFew && !session.processing_stopped && (
        <section className="cl-ask">
          <Heading level={3}>Le traitement s'est arrêté</Heading>
          <Text color="secondary">
            {dev
              ? failure
              : `${failedStage ? `« ${failedStage.label} » : ` : ""}${plain}`}
          </Text>
          <Text type="supporting">
            Les étapes réussies sont gardées ; reprendre ne relance que le
            reste.
          </Text>
          <div className="cl-ask__actions">
            <Button
              label="Reprendre"
              variant="primary"
              clickAction={() => resume()}
            />
          </div>
        </section>
      )}
      {resumeError && (
        <Banner
          status="error"
          title="La reprise a échoué"
          description={resumeError}
        />
      )}
      {detail.source && !detail.source.file_present && !gone && (
        <Banner
          status="error"
          title="Enregistrement introuvable"
          description={`Le fichier ${detail.source.file_name} n'est plus dans le dossier de la séance. A-t-il été déplacé ou supprimé dans le Finder ?`}
        />
      )}
      {transcriptError && (
        <Banner
          status="error"
          title="Transcript illisible"
          description={transcriptError}
        />
      )}
      {/* The stages one by one, with their provenance (P7): in developer mode, and when
          something stopped, to see where. */}
      {(dev ||
        failed ||
        detail.stages.some((s) => s.state === "stalled" || s.stale || s.provenance_unreadable)) && (
        <StageList
          stages={detail.stages}
          onShowProvenance={onShowProvenance}
          stoppedByUser={session.processing_stopped}
        />
      )}
      {!finishing && session.job_state === "done" && attributed && !transcriptError && (
        <Spinner label="Chargement du transcript" />
      )}
      {session.job_state === "done" && !attributed && (
        <Banner
          status="error"
          title="Traitement terminé, mais le transcript est absent"
          description="L'étape « Qui a dit quoi » n'a pas de résultat réussi. Consultez les étapes ci-dessus."
        />
      )}
    </main>
  );
}

function SourceInfo({ detail }: { detail: SessionDetail }) {
  const source = detail.source;
  if (!source) return null;
  return (
    <section>
      <Heading level={3}>Enregistrement</Heading>
      <MetadataList label={{ position: "start", width: 110 }}>
        <MetadataListItem label="Fichier d'origine">
          {source.original_name}
        </MetadataListItem>
        <MetadataListItem label="Taille">
          {formatBytes(source.size_bytes)}
        </MetadataListItem>
        <MetadataListItem label="Format">
          {[
            source.codec,
            source.sample_rate ? `${source.sample_rate / 1000} kHz` : null,
            source.channels ? plural(source.channels, "canal", "canaux") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </MetadataListItem>
        <MetadataListItem label="Empreinte">
          <code className="cl-code" title={source.sha256}>
            {source.sha256.slice(0, 16)}…
          </code>
        </MetadataListItem>
      </MetadataList>
    </section>
  );
}

/** A recording not processed yet: still being recorded, stopped on battery (spec §7.4:
 *  the user decides), or repaired after a crash. Never an import, processed at once. */
function NotProcessed({
  detail,
  onProcess,
}: {
  detail: SessionDetail;
  onProcess: () => Promise<void>;
}) {
  const source = detail.source;
  const [battery, setBattery] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.power().then(
      (p) => setBattery(p.on_battery),
      (e: Error) =>
        setError(`Impossible de savoir si le Mac est branché : ${e.message}`),
    );
  }, []);
  if (source?.capture_state === "recording") {
    return (
      <Banner
        status="info"
        title="Enregistrement en cours"
        description="Cette séance est en train d'être enregistrée."
        endContent={
          <Button
            size="sm"
            label="Y aller"
            onClick={() => (window.location.hash = "#/enregistrement")}
          />
        }
      />
    );
  }
  if (source?.origin !== "captured") {
    return (
      <Banner
        status="warning"
        title="Aucun traitement n'a été demandé pour cet enregistrement"
        description="Cela ne devrait pas arriver après un import : signalez-le."
      />
    );
  }
  if (source.duration_s === null) {
    return (
      <Banner
        status="error"
        title="Fichier illisible"
        description={`Le fichier de cet enregistrement (${source.file_name}) n'a pas pu être relu. Il reste dans le dossier de la séance ; rien n'a été effacé.`}
      />
    );
  }
  if (!source.duration_s) {
    return (
      <Banner
        status="warning"
        title="Rien n'a été enregistré"
        description="Le micro n'a rien donné pendant cet enregistrement : il n'y a rien à traiter."
      />
    );
  }
  const minutes = Math.max(1, Math.round((source.duration_s / 3600) * 10));
  return (
    <div className="cl-notprocessed">
      {source.capture_state === "recovered" && (
        <Banner
          status="warning"
          title="Enregistrement interrompu, récupéré"
          description={`Coulisses s'est arrêté pendant l'enregistrement. Les ${formatDuration(source.duration_s)} écrites sur le disque sont gardées ; au plus quelques secondes manquent à la fin.`}
        />
      )}
      {/* On battery, the processing waits for a click (ADR 0027): said calmly, at a glance. */}
      <div className="cl-wait">
        {battery ? (
          <BatteryMedium size={22} strokeWidth={1.75} aria-hidden />
        ) : (
          <Hourglass size={22} strokeWidth={1.75} aria-hidden />
        )}
        <div className="cl-wait__text">
          <Text>
            {battery
              ? "Le Mac est sur batterie : le traitement attend votre accord."
              : "Cette séance n'est pas encore traitée."}
          </Text>
          <Text type="supporting">
            Environ {minutes} min de calcul
            {battery ? " ; mieux vaut brancher le Mac d'abord." : "."}
          </Text>
        </div>
        <Button
          label="Traiter maintenant"
          variant="primary"
          clickAction={async () => {
            try {
              await onProcess();
              setError(null);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        />
      </div>
      {error && <Banner status="error" title="Refusé" description={error} />}
    </div>
  );
}

/** Where the session is: its space, then its project, chosen here to move it (spec
 *  §7.11). The source (captured, imported) is said in passing. */
function ProjectCrumb({
  session,
  projects,
  onMoved,
  onError,
}: {
  session: Session;
  projects: Project[];
  onMoved: (session: Session) => void;
  onError: (message: string) => void;
}) {
  const own = projects.filter(
    (p) =>
      p.space_id === session.space_id &&
      (!p.archived || p.id === session.project_id),
  );
  return (
    <div className="cl-crumb">
      <Folder size={14} strokeWidth={1.75} aria-hidden />
      <a href={`#/espaces/${session.space_id}`}>{session.space_name}</a>
      <span aria-hidden>›</span>
      <select
        className="cl-crumb__select"
        aria-label="Projet de la séance"
        value={session.project_id ?? ""}
        onChange={(e) => {
          const next = e.target.value ? Number(e.target.value) : null;
          api
            .setSessionProject(session.id, next)
            .then(onMoved, (err: Error) => onError(err.message));
        }}
      >
        <option value="">Aucun projet</option>
        {own.map((p) => (
          <option key={p.id} value={p.id} disabled={p.archived}>
            {p.name}
            {p.archived ? " (archivé)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}


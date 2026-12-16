import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Text } from "@astryxdesign/core/Text";
import { api, type Engine, type ModelAction, type ModelsView } from "../api.ts";
import { useDevMode } from "../devMode.ts";
import { appUpdates, useSparkleFirst } from "../appBridge.ts";
import { gigabytes, percent } from "../models.ts";
import { readEngines, useEngines } from "./Engines.tsx";
import { Onboarding } from "./Onboarding.tsx";

import {
  engineStep,
  onStepsChanged,
  pendingNotices,
  settleReplacements,
  stepsChanged,
  stillAsked,
  takesUpLacking,
  opensAtLaunch,
  updateNotices,
  lastModelsView,
  type Choice,
  type InstallNotice,
  type Replacing,
  type UpdateNotice,
} from "../steps.ts";
import { basePieces, lineStarted, lineState, progressLines } from "../onboarding.ts";
import { MissingDialog } from "./Missing.tsx";
import { ICON, LABELS } from "./pieceWords.ts";

/** The ring's length (r = 20), as in the progress tiles. */
const RING = 2 * Math.PI * 20;
const capital = (text: string) =>
  text.charAt(0).toLocaleUpperCase("fr") + text.slice(1);

/** The updates the engine's state asks about (ADR 0049): read once at launch, kept up to
 *  date by whoever reads the models' view again. `open`: the window, opened at launch when
 *  one is left that was not kept for good, never while recording. What the user chose is
 *  done here, the window open or not: a download is followed, and a replaced model removed
 *  once its successor is installed. */
export function useUpdateNotices(recordingPage: boolean) {
  const [view, setView] = useState<ModelsView | null>(null);
  const [actions, setActions] = useState<ModelAction[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  /** Whether the launch chose to open the window: no card flashes before it. */
  const [launched, setLaunched] = useState(false);
  /** An update asked from the settings (« Remplacer… »): shown first, even if answered
   *  « later » in this window before. */
  const [asked, setAsked] = useState<string | null>(null);
  /** A removal that could not be done after a replacement: said in the window, which
   *  opens again for it if it was closed (P8). */
  const [failed, setFailed] = useState<string | null>(null);
  const replacing = useRef<Replacing[]>([]);
  /** The old models this page still has to remove: lost on reload, then asked again. */
  const [clearing, setClearing] = useState<string[]>([]);
  const readClearing = useCallback(
    () => setClearing(replacing.current.flatMap((r) => r.remove)),
    [],
  );
  // Unread: the updates are said as without it, from the models alone; the settings say why.
  const { engines } = useEngines(
    useCallback((message: string) => console.warn("updates: the engines:", message), []),
  );
  const onRecordingPage = useRef(recordingPage);
  onRecordingPage.current = recordingPage;
  // The app's window first (ADR 0101): the launch's decision waits until Sparkle's closes.
  const sparkleFirst = useSparkleFirst();
  const sparkleFirstNow = () => appUpdates()?.state.sparkleFirst ?? false;
  const [held, setHeld] = useState(false);

  useEffect(
    () =>
      onStepsChanged((next) => {
        setView(next);
        setActions(next.actions);
      }),
    [],
  );
  /** What the launch reads, and whether the window opens: null when the models cannot be
   *  read. Read again when Sparkle's window closes, so nothing done meanwhile is missed. */
  const readLaunch = useCallback(async () => {
    let models: ModelsView;
    try {
      models = await api.engineModels();
    } catch (e) {
      // Said in the settings, where the models are read again.
      console.warn("updates: the models could not be read:", (e as Error).message);
      return null;
    }
    // Each read on its own: one that fails does not hide the updates.
    const kept = await api.dismissedSteps().catch((e: Error) => {
      console.warn("updates: the ones kept for good could not be read:", e.message);
      return [] as string[];
    });
    const recording = await api.recording().catch(() => "unknown" as const);
    const known: Engine[] = await readEngines().catch(() => []);
    const sessions = await api.sessions().catch(() => null);
    const left = pendingNotices(updateNotices(models, known), kept);
    const opens = opensAtLaunch(left, models.actions, sessions, recording, onRecordingPage.current);
    return { models, kept, opens };
  }, []);

  useEffect(() => {
    let gone = false;
    void (async () => {
      const read = await readLaunch();
      if (gone) return;
      if (read) {
        // Kept for the Transcription tab, which then opens at once (steps.ts); after the
        // kept steps are read, so the dot never counts one kept for good.
        stepsChanged(read.models);
        setView(read.models);
        setActions(read.models.actions);
        setDismissed(read.kept);
        // Sparkle's window first (ADR 0101): the engine's waits for it to close.
        if (read.opens) {
          if (sparkleFirstNow()) setHeld(true);
          else setOpen(true);
        }
      }
      // Held or not, the rest of the page goes on: the card is never lost behind a signal
      // that does not come.
      setLaunched(true);
    })();
    return () => {
      gone = true;
    };
  }, [readLaunch]);

  // Held at launch: Sparkle's window closed, the launch's rule is asked again.
  useEffect(() => {
    if (!held || sparkleFirst) return;
    setHeld(false);
    void (async () => {
      const read = await readLaunch();
      if (read?.opens) setOpen(true);
    })();
  }, [held, sparkleFirst, readLaunch]);

  const reload = useCallback(async () => {
    stepsChanged(await api.engineModels());
  }, []);
  const refreshActions = useCallback(async () => {
    setActions(await api.modelActions());
  }, []);

  // While something downloads or installs: its progress, twice a second; the view again
  // once it ends (what is on the disk changed).
  const busy = actions.some((a) => a.state === "running");
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(async () => {
      try {
        const next = await api.modelActions();
        const ended = actions.some(
          (a) =>
            a.state === "running" &&
            !next.some(
              (n) =>
                n.kind === a.kind && n.name === a.name && n.state === "running",
            ),
        );
        setActions(next);
        if (ended) await reload();
      } catch (e) {
        // The service gone: the frame says it; the next tick tries again.
        console.warn("updates: following the downloads:", (e as Error).message);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [busy, actions, reload]);

  // A replacement: the old model goes once the new one is installed; if its download
  // failed or was stopped, nothing is removed (the window offers the choice again).
  useEffect(() => {
    if (!view || !replacing.current.length) return;
    const { ready, left } = settleReplacements(
      replacing.current,
      view,
      actions,
    );
    replacing.current = left;
    if (!ready.length) return readClearing();
    void (async () => {
      try {
        for (const key of ready.flatMap((r) => r.remove))
          await api.removeModel(key);
      } catch (e) {
        setFailed(
          `Le nouveau modèle est installé, mais l'ancien n'a pas pu être supprimé : ${(e as Error).message}`,
        );
        // Never over a recording: then the dot on « Réglages » and the next opening say it.
        const recording = await api.recording().catch(() => "unknown" as const);
        if (recording === null && !onRecordingPage.current) setOpen(true);
      }
      try {
        await reload();
      } catch (e) {
        // The service gone: the frame says it.
        console.warn(
          "updates: reading the models again:",
          (e as Error).message,
        );
      }
      readClearing();
    })();
  }, [view, actions, reload, readClearing]);

  /** What the user chose, done: each action asked of the service; a refusal is thrown, to
   *  be said in the window. */
  const choose = useCallback(
    async (notice: UpdateNotice, choice: Choice) => {
      const drop = () => {
        replacing.current = replacing.current.filter((r) => r.id !== notice.id);
        readClearing();
      };
      if (choice.kind === "later") return drop();
      if (choice.kind === "keep") {
        drop();
        setDismissed(await api.dismissSteps([notice.id]));
        return;
      }
      if (
        notice.kind === "engine" &&
        notice.renew.length &&
        (await api.sessions()).some((s) => s.job_state === "running")
      )
        throw new Error(
          "Un traitement est en cours et se sert du moteur : attendez sa fin, ou arrêtez-le.",
        );
      if ((choice.kind === "replace" || choice.kind === "update") && notice.remove.length)
        replacing.current = [
          ...replacing.current,
          {
            id: notice.id,
            remove: notice.remove,
            when: notice.download,
            // What ended before this choice says nothing about it.
            before: actions
              .filter(
                (a) => a.kind === "model" && notice.download.includes(a.name),
              )
              .map((a) => a.started_at),
          },
        ];
      readClearing();
      let refused: unknown = null;
      try {
        if (choice.kind === "removeOld")
          for (const key of notice.remove) await api.removeModel(key);
        if (choice.kind === "removeEnvironments")
          for (const path of notice.removeEnvironments)
            await api.removeEnvironment(path);
        // What the sessions lack first: an old model goes only once all the rest is asked.
        for (const key of notice.download) await api.downloadModel(key);
        for (const name of notice.install) await api.installEnvironment(name);
        if (notice.kind === "engine")
          for (const key of notice.renew) await api.replaceModel(key);
      } catch (e) {
        drop();
        refused = e;
      }
      try {
        await refreshActions();
        await reload();
      } catch (e) {
        // The service gone: the frame says it; what was asked runs on.
        console.warn(
          "updates: reading the models again:",
          (e as Error).message,
        );
      }
      if (refused) throw refused;
    },
    [actions, refreshActions, reload, readClearing],
  );

  /** A download or an install stopped from the window (it resumes next time). */
  const stop = useCallback(
    async (action: ModelAction) => {
      await api.cancelModelAction(action.kind, action.name);
      await refreshActions();
    },
    [refreshActions],
  );

  const notices = view ? pendingNotices(updateNotices(view, engines ?? []), dismissed) : [];
  return {
    notices,
    engines: engines ?? [],
    actions,
    clearing,
    open,
    setOpen,
    launched,
    asked,
    /** Opens the window on this update. */
    openOn: useCallback((id: string) => {
      setAsked(id);
      setOpen(true);
    }, []),
    clearAsked: useCallback(() => setAsked(null), []),
    choose,
    stop,
    failed,
    clearFailed: useCallback(() => setFailed(null), []),
  };
}

/** The window: one update at a time, light: its nature, one sentence, a few figures, then
 *  its two ways out, the recommended one first. Each way out says what it does before it
 *  is done (the network, the space freed): choosing it is the user's explicit decision
 *  (P1, P8). Closing it (Escape) is « later ». */
export function UpdateNoticesDialog({
  isOpen,
  notices,
  asked = null,
  onAskedAnswered,
  actions,
  failed,
  waiting = 0,
  clearing,
  onChoose,
  onStop,
  onClose,
  onFailedRead,
}: {
  isOpen: boolean;
  notices: UpdateNotice[];
  /** The one asked from the settings: shown first, even if passed before. */
  asked?: string | null;
  /** The asked one was answered: it follows the usual rule again. */
  onAskedAnswered?: () => void;
  actions: ModelAction[];
  failed: string | null;
  /** The sessions that wait for the engine's update. */
  waiting?: number;
  /** The old models on their way out, once their successor is there. */
  clearing: string[];
  onChoose: (notice: UpdateNotice, choice: Choice) => Promise<void>;
  onStop: (action: ModelAction) => Promise<void>;
  onClose: () => void;
  onFailedRead: () => void;
}) {
  const dev = useDevMode();
  /** The updates answered in this window, in order. */
  const [passed, setPassed] = useState<string[]>([]);
  /** The one whose way out is being done: followed until it is. */
  const [working, setWorking] = useState<UpdateNotice | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  // The one being done stays the same while it changes form (a replacement whose new
  // model is installed, its old one being removed).
  /** « Ce qui manque » closed: « later » for this session, whatever lacks by then. */
  const [lackingLater, setLackingLater] = useState(false);
  const queue = stillAsked(notices, passed, asked, lackingLater).filter(
    (n) => !(working && sameUpdate(n, working, clearing)),
  );
  const shown = working ?? queue[0] ?? null;
  const next = queue[0] ?? null;

  // The first launch: its own steps (ADR 0079), kept until closed, even once what it
  // downloads is there and the update itself is gone.
  const [welcoming, setWelcoming] = useState(false);
  const welcome = shown?.kind === "install" && shown.welcome;
  useEffect(() => {
    if (isOpen && welcome) setWelcoming(true);
  }, [isOpen, welcome]);
  // Later, what the processing lacks: the « Ce qui manque » window (ADR 0079), kept until
  // closed, even once it is all there.
  const [lacking, setLacking] = useState<InstallNotice | null>(null);
  useEffect(() => {
    if (takesUpLacking(isOpen, shown, welcoming, lackingLater))
      setLacking((current) => current ?? (shown as InstallNotice));
  }, [isOpen, shown, welcoming, lackingLater]);

  // A removal that failed after a replacement: back to the choices, the error said.
  useEffect(() => {
    if (failed) setWorking(null);
  }, [failed]);
  // The engine's update already under way (asked before this page was opened): followed.
  const underWay =
    working === null &&
    shown?.kind === "engine" &&
    actions.some((a) => a.state === "running" && concerns(shown, a));
  useEffect(() => {
    if (underWay) setWorking(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once it starts
  }, [underWay]);
  // Nothing runs any more and something was not asked, or was refused: the choices again.
  const step = working?.kind === "engine" ? engineStep(working, notices, actions, clearing) : null;
  useEffect(() => {
    if (step !== "again" || !working) return;
    setPassed((ids) => ids.filter((id) => id !== working.id));
    setWorking(null);
  }, [step, working]);
  // Closed while nothing runs: opened again on the choices, never on a frozen « en cours ».
  useEffect(() => {
    if (!isOpen && working && !actions.some((a) => a.state === "running" && concerns(working, a)))
      setWorking(null);
  }, [isOpen, working, actions]);
  // Every update answered: the window has nothing more to say.
  useEffect(() => {
    if (isOpen && shown === null && passed.length) onClose();
  }, [isOpen, shown, passed.length, onClose]);

  if (welcoming || (isOpen && welcome))
    return (
      <Onboarding
        isOpen={isOpen}
        actions={actions}
        onClose={() => {
          // Closed: everything waits for the next launch. What still downloads goes on,
          // followed in Réglages › Transcription; no other window opens behind it.
          setWelcoming(false);
          setLackingLater(true);
          setLacking(null);
          onClose();
        }}
      />
    );
  const view = lastModelsView();
  if (lacking && view && isOpen)
    return (
      <MissingDialog
        view={view}
        pieces={basePieces(view)}
        chosen={[]}
        startedAlready={progressLines(basePieces(view), [], LABELS).some(
          (line) => lineStarted(line, actions),
        )}
        onStarted={() =>
          void api
            .engineModels()
            .then(stepsChanged)
            .catch((e: Error) =>
              // The service gone: the frame says it; the window follows the downloads.
              console.warn("updates: reading the models again:", e.message),
            )
        }
        onClose={() => {
          // Closed: « later », asked again at the next launch.
          setLackingLater(true);
          setLacking(null);
          if (!queue.some((n) => n.kind !== "install")) onClose();
        }}
      />
    );
  if (!shown || shown.kind === "install") return null;

  const pick = async (choice: Choice) => {
    setChoosing(true);
    setRefused(null);
    try {
      await onChoose(shown, choice);
      setPassed((ids) => [...ids, shown.id]);
      if (shown.id === asked) onAskedAnswered?.();
      if (choice.kind !== "later" && choice.kind !== "keep") setWorking(shown);
    } catch (e) {
      setRefused((e as Error).message);
    } finally {
      setChoosing(false);
    }
  };

  // Being done: what runs for it, what stopped, whether it is over.
  const live = notices.find((n) => sameUpdate(n, shown, clearing)) ?? null;
  const own = (a: ModelAction) => concerns(shown, a);
  const running = actions.filter((a) => own(a) && a.state === "running");
  const stopped = actions.filter(
    (a) => own(a) && (a.state === "failed" || a.state === "cancelled"),
  );
  const done =
    step !== null
      ? step === "done"
      : working !== null && live === null && running.length === 0;
  const fetched = step === "settling";
  // Renewed: removed before its download, so gone once that was asked here, even stopped.
  // Replaced: once the update is done.
  const oldGone =
    shown.kind === "engine" &&
    working !== null &&
    shown.renew.every((key) => actions.some((a) => a.kind === "model" && a.name === key)) &&
    (shown.remove.length === 0 || done);
  // The engine's pieces make one tile: their progress as one.
  const whole =
    shown.kind === "engine"
      ? lineState(
          {
            key: shown.id,
            label: shown.title,
            models: [...shown.download, ...shown.renew],
            environments: shown.install,
          },
          { readiness: { missing: [] } },
          actions,
        )
      : null;
  const error = failed ?? refused;

  const [primary, other] = [...shown.choices].sort(
    (a, b) => Number(b.recommended) - Number(a.recommended),
  );
  const stopAll = async (some: ModelAction[]) => {
    try {
      for (const action of some) await onStop(action);
    } catch (e) {
      setRefused((e as Error).message);
    }
  };
  const progressOf = (key: string) =>
    actions.find(
      (a) => a.kind === "model" && a.name === key && a.state === "running",
    ) ?? null;

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      width={560}
      aria-label={shown.title}
    >
      {/* The same window as the onboarding and « Ce qui manque » (ADR 0079): a title,
          tiles, the buttons at the bottom; it keeps its size from the choice to the end. */}
      <div className="cl-onb cl-update">
        <h2 className="cl-onb__title">
          {working === null
            ? shown.title
            : done
              ? "C'est fait"
              : shown.kind === "engine"
                ? stopped.length && !running.length
                  ? "La mise à jour n'est pas finie"
                  : "Mise à jour en cours"
                : shown.kind === "replacement" && shown.download.length
                  ? "Remplacement en cours"
                : "C'est en cours"}
        </h2>
        {error && (
          <Banner
            status="error"
            title="Ce n'est pas fini"
            description={error}
            isDismissable
            onDismiss={() => (failed ? onFailedRead() : setRefused(null))}
          />
        )}
        {working === null && shown.explanation && (
          <p className="cl-onb__text">
            {shown.explanation}
            {shown.kind === "engine" && waiting > 0 && ` ${waiting} ${waiting > 1 ? "attendent" : "attend"}.`}
          </p>
        )}
        <div
          className="cl-update__tiles"
          data-swap={(shown.kind !== "cleanup" && shown.tiles.length === 2) || undefined}
        >
          {shown.tiles.map((tile, i) => {
            const Icon = ICON[tile.piece];
            const followed = working !== null && tile.role === "new";
            const current = !followed
              ? []
              : whole
                ? running
                : [progressOf(tile.key)].filter((a) => a !== null);
            const measured = !current.length
              ? null
              : whole
                ? whole.kind === "running"
                  ? whole.percent
                  : null
                : percent(current[0]);
            const halted = !followed
              ? null
              : ((whole
                  ? stopped[0]
                  : stopped.find((a) => a.kind === "model" && a.name === tile.key)) ?? null);
            // Downloaded: there, even while the old one goes and the engine is read again.
            const there = done || (followed && fetched);
            const share = there ? 100 : (measured ?? 0);
            return (
              <Fragment key={tile.key}>
                {i > 0 && shown.kind !== "cleanup" && (
                  <span className="cl-update__arrow" aria-hidden>
                    <ArrowRight size={20} strokeWidth={2} />
                  </span>
                )}
                <div className="cl-onb__tile" data-old={tile.role === "old" || undefined}>
                  {working !== null && tile.role === "new" ? (
                    <span className="cl-ring" data-done={there || undefined}>
                      <svg viewBox="0 0 44 44" aria-hidden>
                        <circle className="cl-ring__track" cx="22" cy="22" r="20" />
                        <circle
                          className="cl-ring__value"
                          cx="22"
                          cy="22"
                          r="20"
                          style={{
                            strokeDasharray: RING,
                            strokeDashoffset: RING * (1 - share / 100),
                          }}
                        />
                      </svg>
                      <span className="cl-ring__icon">
                        {there ? (
                          <Check size={16} strokeWidth={2.5} aria-hidden />
                        ) : (
                          <Icon size={18} strokeWidth={1.75} aria-hidden />
                        )}
                      </span>
                    </span>
                  ) : (
                    <span className="cl-onb__icon">
                      <Icon size={20} strokeWidth={1.75} aria-hidden />
                    </span>
                  )}
                  <span className="cl-onb__name">{tile.name}</span>
                  <span className="cl-onb__what">{tile.what}</span>
                  {working === null ? (
                    <span className="cl-onb__size">
                      {tile.bytes === null ? "" : gigabytes(tile.bytes)}
                    </span>
                  ) : (
                    <div className="cl-missing__foot">
                      <div className="cl-missing__row">
                        {current.length > 0 ? (
                          <button
                            type="button"
                            className="cl-linkbtn cl-missing__act"
                            onClick={() => void stopAll(current)}
                          >
                            Arrêter
                          </button>
                        ) : (
                          <span />
                        )}
                        <span className="cl-onb__pct">
                          {tile.role === "new"
                            ? there
                              ? "Prêt"
                              : current.length > 0
                                ? measured === null
                                  ? "En cours"
                                  : `${measured} %`
                                : halted
                                  ? halted.state === "failed"
                                    ? "Échoué"
                                    : "Arrêté"
                                  : "En attente"
                            : (shown.kind === "engine" ? oldGone : done)
                              ? "Supprimé"
                              : done
                                ? "Encore là"
                                : "En attente"}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </Fragment>
            );
          })}
        </div>
        {working === null && shown.gains.length > 0 && (
          <dl className="cl-update__gains">
            {shown.gains.map((gain) => (
              <div key={gain.label}>
                <dd>{capital(gain.value)}</dd>
                <dt>{gain.label}</dt>
              </div>
            ))}
          </dl>
        )}
        {working === null && shown.note && (
          <p className="cl-onb__text">{shown.note}</p>
        )}
        {dev && working === null && (shown.evidence || shown.tiles.length) && (
          <Text type="supporting">
            {[shown.evidence, shown.tiles.map((t) => t.key).join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        )}
        {working !== null && !done && running.length > 0 && (
          <p className="cl-onb__text">
            Vous pouvez fermer cette fenêtre :{" "}
            {shown.kind === "engine" ? "la mise à jour" : "le remplacement"} continue.
          </p>
        )}
        {stopped.map((action) => (
          <p key={`${action.kind}:${action.name}`} className="cl-onb__failed">
            {action.error}
            {dev && action.detail ? ` (${action.detail})` : ""}
          </p>
        ))}
        {working === null ? (
          <div className="cl-onb__actions cl-onb__actions--end">
            <div className="cl-onb__right">
              <Button
                label={other.label}
                variant="ghost"
                isDisabled={choosing}
                onClick={() => void pick(other)}
              />
              <Button
                label={primary.label}
                variant="primary"
                isLoading={choosing}
                onClick={() => void pick(primary)}
              />
            </div>
          </div>
        ) : (
          <div className="cl-onb__actions cl-onb__actions--end">
            <div className="cl-onb__right">
              {stopped.length > 0 && running.length === 0 && (
                // No longer offered once an old piece is gone: the engine's card has the rest.
                shown.kind === "engine" && !notices.some((n) => n.kind === "engine") ? (
                  <Button
                    label="Voir dans les Réglages"
                    variant="ghost"
                    onClick={() => {
                      onClose();
                      window.location.hash = "#/reglages?onglet=transcription";
                    }}
                  />
                ) : (
                  <Button
                    label="Revenir aux choix"
                    variant="ghost"
                    onClick={() => {
                      setPassed((ids) => ids.filter((id) => id !== shown.id));
                      setWorking(null);
                    }}
                  />
                )
              )}
              <Button
                label={next ? "Suivant" : "Fermer"}
                variant="primary"
                onClick={() => (next ? setWorking(null) : onClose())}
              />
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Whether a download or an install is one of this update's. */
function concerns(notice: UpdateNotice, a: ModelAction): boolean {
  return a.kind === "environment"
    ? notice.install.includes(a.name)
    : notice.download.includes(a.name) ||
        (notice.kind !== "install" && notice.renew.includes(a.name));
}

/** Whether `a`, as it stands, is still the update `b` being done: a replacement by its old
 *  model, a cleanup or an install by its id. The engine's is over once its old models went. */
function sameUpdate(a: UpdateNotice, b: UpdateNotice, clearing: string[]): boolean {
  if (b.kind === "engine")
    return (
      a.kind === "engine" ||
      (a.kind === "replacement" && a.remove.every((key) => clearing.includes(key)))
    );
  if (a.kind !== b.kind) return false;
  if (a.kind === "replacement") return a.remove.join() === b.remove.join();
  return a.id === b.id;
}

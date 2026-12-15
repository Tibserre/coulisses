import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Heading } from "@astryxdesign/core/Heading";
import { Popover } from "@astryxdesign/core/Popover";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { Check } from "lucide-react";
import { api, type Engine, type ModelAction, type ModelsView } from "../api.ts";
import { engineChoice, hourSource, hourTime, included, installedEngines, lower, weaker } from "../engines.ts";
import { gigabytes } from "../models.ts";
import { lineState, type ProgressLine } from "../onboarding.ts";
import { onStepsChanged, stepsChanged } from "../steps.ts";

/** The last reading, kept for every screen: each one measures the disk (two seconds), so
 *  it is asked again only once something changed, and once for all who ask together. */
let last: Engine[] | null = null;
let stale = true;
let reading: Promise<Engine[]> | null = null;
/** Goes up at each change: a reading asked before one is asked again, never kept. */
let version = 0;

function changed() {
  version += 1;
  stale = true;
}

/** Its time per hour, saying on hover whether this Mac measured it (P7). */
function HourTime({ engine, children }: { engine: Engine; children: ReactElement }) {
  return <Tooltip content={hourSource(engine)}>{children}</Tooltip>;
}

export function readEngines(): Promise<Engine[]> {
  reading ??= (async () => {
    for (;;) {
      const asked = version;
      const next = await api.engines();
      if (asked !== version) continue;
      stale = false;
      return (last = next);
    }
  })().finally(() => (reading = null));
  return reading;
}

// Not at each step of a download: nothing new on the disk until it ends.
const idle = (view: ModelsView) => !view.actions.some((a) => a.state === "running");
onStepsChanged((view) => {
  if (idle(view)) changed();
});

/** The engines, read again when what is on this Mac changes (ADR 0100). */
export function useEngines(onError: (message: string) => void) {
  const [engines, setEngines] = useState<Engine[] | null>(last);
  const keep = useCallback((next: Engine[]) => {
    changed();
    setEngines((last = next));
  }, []);
  const reload = useCallback(
    () => readEngines().then(setEngines, (e: Error) => onError(e.message)),
    [onError],
  );
  useEffect(() => {
    if (stale) void reload();
    return onStepsChanged((view) => {
      if (idle(view)) void reload();
    });
  }, [reload]);
  return { engines, keep, reload };
}

/** The engines on this Mac, each with its time, floating under what opens it: for one
 *  session only, until its processing starts. */
export function EnginePick({
  engines,
  value,
  onPick,
  children,
}: {
  engines: Engine[];
  value: string;
  onPick: (engine: Engine) => void;
  /** What opens it: a button. */
  children: ReactElement;
}) {
  const [isOpen, setOpen] = useState(false);
  return (
    <Popover
      isOpen={isOpen}
      onOpenChange={setOpen}
      label="Moteur de cette séance"
      placement="below"
      alignment="start"
      width={248}
      padding={1}
      content={
        <ul className="cl-spacepick" aria-label="Moteur de cette séance">
          {engines.map((e) => (
            <li key={e.profile}>
              <button
                type="button"
                className="cl-spacepick__item"
                aria-current={e.profile === value || undefined}
                onClick={() => {
                  setOpen(false);
                  if (e.profile !== value) onPick(e);
                }}
              >
                <span className="cl-modelpick__option">
                  <span>{e.label}</span>
                  <HourTime engine={e}>
                    <span className="cl-modelpick__about">{hourTime(e)} par heure</span>
                  </HourTime>
                </span>
                {e.profile === value && <Check size={16} strokeWidth={1.75} aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      }
    >
      {children}
    </Popover>
  );
}

/** « Quel moteur ? » at the first launch: two cards, one to choose. */
export function EngineCards({
  engines,
  value,
  onPick,
}: {
  engines: Engine[];
  value: string;
  onPick: (profile: string) => void;
}) {
  const name = useId();
  return (
    <div className="cl-engines" role="radiogroup" aria-label="Moteur">
      {engines.map((e, k) => {
        const base = included(e, engines);
        const brings = base ? undefined : engines.find((o) => o !== e && included(o, engines));
        return (
          <label key={e.profile} className="cl-engine">
            <input
              type="radio"
              className="cl-sr-only"
              name={name}
              checked={e.profile === value}
              onChange={() => onPick(e.profile)}
            />
            <span className="cl-engine__radio" aria-hidden />
            <span className="cl-engine__head">
              <span className="cl-engine__name">{base ? `${e.label} seul` : e.label}</span>
              {/* The one Coulisses ships as the default comes first. */}
              {k === 0 && <span className="cl-engine__reco">Recommandé</span>}
            </span>
            <HourTime engine={e}>
              <span className="cl-engine__time">
                <b>{hourTime(e)}</b>
                <span>par heure enregistrée</span>
              </span>
            </HourTime>
            {e.strengths?.length ? (
              <span className="cl-engine__marks">
                {e.strengths.map((s) => (
                  <span key={s.label}>
                    {s.label}
                    <span role="img" aria-label={`${s.score} sur 3`}>
                      {[1, 2, 3].map((n) => (
                        <i key={n} data-on={n <= s.score || undefined} />
                      ))}
                    </span>
                  </span>
                ))}
              </span>
            ) : (
              <span className="cl-onb__text">{e.summary}</span>
            )}
            <span className="cl-engine__foot">
              {brings && (
                <span className="cl-engine__with">
                  <Check size={14} strokeWidth={2.25} aria-hidden />
                  {brings.label} inclus
                </span>
              )}
              <b>{e.download_bytes ? gigabytes(e.download_bytes) : "Installé"}</b>
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** « Moteur », first in Réglages › Transcription: the one by default when there is a
 *  choice, then a card each. The included one cannot be removed. */
export function EnginesSection({
  onError,
  onUpdate,
}: {
  onError: (message: string | null) => void;
  /** Opens the update's window; absent while nothing is to update. */
  onUpdate?: () => void;
}) {
  const { engines, keep, reload } = useEngines(onError);
  const [actions, setActions] = useState<ModelAction[]>([]);
  const [working, setWorking] = useState(false);
  const [removing, setRemoving] = useState<Engine | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  /** What the engine would not remove: said (P8). */
  const [kept, setKept] = useState<string[]>([]);

  /** The rest of the tab (« Sur ce Mac ») follows. */
  const reread = useCallback(async () => stepsChanged(await api.engineModels()), []);
  const readActions = useCallback(
    () => api.modelActions().then(setActions, (e: Error) => onError(e.message)),
    [onError],
  );
  useEffect(() => {
    void readActions();
    return onStepsChanged((view) => setActions(view.actions));
  }, [readActions]);
  const running = actions.some((a) => a.state === "running");
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void readActions(), 1000);
    return () => window.clearInterval(timer);
  }, [running, readActions]);
  // A download over: what is on the disk changed.
  const was = useRef(running);
  useEffect(() => {
    if (was.current && !running) {
      changed();
      void reload();
    }
    was.current = running;
  }, [running, reload]);

  const act = async (what: () => Promise<unknown>, said: (message: string | null) => void) => {
    setWorking(true);
    said(null);
    let failure: string | null = null;
    try {
      await what();
    } catch (e) {
      failure = (e as Error).message;
    }
    // Refused too: part of it may be done (a download started, a model removed).
    try {
      await reread();
    } catch (e) {
      failure ??= (e as Error).message;
    }
    if (failure) said(failure);
    setWorking(false);
  };
  const install = (engine: Engine) =>
    void act(async () => {
      const { to_replace } = await api.installEngine(engine.profile);
      // Damaged: useless as it is, so downloaded again. One of an old revision still serves
      // the other engine, whose own update renews it.
      const damaged = engine.missing.flatMap((p) => (p.code === "model_altered" ? (p.model ?? []) : []));
      for (const key of to_replace.filter((k) => damaged.includes(k))) await api.replaceModel(key);
    }, onError);

  const here = installedEngines(engines ?? []);
  const current = engines?.find((e) => e.default);
  const choice = engineChoice(engines ?? [], current);
  const other = removing && here.find((e) => e.profile !== removing.profile);
  const lost = removing && other && weaker(removing, other);

  return (
    <section className="cl-settings__section">
      <div className="cl-disk__head">
        <Heading level={3}>Moteur</Heading>
        {current && choice && (
          <div className="cl-enginedefault">
            <Text color="secondary">Par défaut</Text>
            <SegmentedControl
              label="Moteur par défaut"
              size="sm"
              value={current.profile}
              isDisabled={working}
              onChange={(profile) =>
                void act(async () => keep(await api.setDefaultEngine(profile)), onError)
              }
            >
              {choice.map((e) => (
                <SegmentedControlItem key={e.profile} value={e.profile} label={e.label} />
              ))}
            </SegmentedControl>
          </div>
        )}
      </div>
      {engines === null ? (
        <Skeleton width="100%" height={76} radius={2} />
      ) : (
        <div className="cl-langcards" data-engines>
          {engines.map((e) => {
            const line: ProgressLine = {
              key: e.profile,
              label: e.label,
              models: [...e.missing.flatMap((p) => p.model ?? []), ...e.outdated],
              environments: e.missing.flatMap((p) => p.environment ?? []),
            };
            const state = lineState(line, { readiness: { missing: e.missing } }, actions);
            const toInstall = e.state === "to_install";
            const toUpdate = e.state === "update";
            const damaged = toInstall && e.missing.some((p) => p.code === "model_altered");
            return (
              <div key={e.profile} className="cl-langcard" data-todo={toInstall || undefined} data-update={toUpdate || undefined}>
                <div className="cl-langcard__line">
                  <Text weight="medium">{e.label}</Text>
                  {toUpdate ? (
                    <span className="cl-langcard__tag">Mise à jour à faire</span>
                  ) : (
                    <Text type="supporting">
                      {included(e, engines) ? "Inclus" : gigabytes(e.own_bytes)}
                    </Text>
                  )}
                </div>
                {(toInstall || toUpdate) && state.kind === "running" ? (
                  <div className="cl-langcard__progress">
                    <ProgressBar
                      label="Téléchargement"
                      value={state.percent ?? 0}
                      isIndeterminate={state.percent === null}
                      hasValueLabel={state.percent !== null}
                    />
                  </div>
                ) : (
                  <div className="cl-langcard__spaces">
                    {toUpdate && !e.ready ? (
                      <span className="cl-langcard__wait">Les séances attendent</span>
                    ) : (
                      <HourTime engine={e}>
                        {/* Outside any control here: reachable with the keyboard. */}
                        <span tabIndex={0}>
                          <Text type="supporting">{hourTime(e)} par heure</Text>
                        </span>
                      </HourTime>
                    )}
                    {toUpdate ? (
                      onUpdate && (
                        <button type="button" className="cl-langcard__go" onClick={onUpdate}>
                          Mettre à jour
                        </button>
                      )
                    ) : toInstall ? (
                      <button
                        type="button"
                        className="cl-linkbtn cl-langcard__act"
                        data-main
                        disabled={working}
                        onClick={() => install(e)}
                      >
                        {damaged ? "Réparer" : state.kind === "failed" ? "Réessayer" : "Installer"}
                      </button>
                    ) : (
                      e.removable &&
                      here.length > 1 && (
                        <button
                          type="button"
                          className="cl-linkbtn cl-langcard__act"
                          disabled={working}
                          onClick={() => {
                            setRefused(null);
                            setRemoving(e);
                          }}
                        >
                          Retirer
                        </button>
                      )
                    )}
                  </div>
                )}
                {damaged && state.kind !== "running" && (
                  <Text type="supporting" color="primary">
                    Un élément est abîmé : il est supprimé, puis téléchargé de nouveau.
                  </Text>
                )}
                {(toInstall || toUpdate) && state.kind === "failed" && (
                  <Text type="supporting" color="primary">
                    {state.error}
                  </Text>
                )}
              </div>
            );
          })}
        </div>
      )}
      {kept.length > 0 && (
        <p className="cl-rec__said" role="status">
          Reste sur ce Mac : {kept.join(", ")}.
        </p>
      )}
      <Dialog
        isOpen={removing !== null}
        onOpenChange={(open) => !open && !working && setRemoving(null)}
        width={560}
        aria-label={removing ? `Retirer le moteur ${lower(removing.label)} ?` : "Retirer"}
      >
        {removing && other && (
          <div className="cl-onb">
            <h2 className="cl-onb__title">Retirer le moteur {lower(removing.label)} ?</h2>
            <p className="cl-onb__text">
              Vos séances seront traitées par le {lower(other.label)}. Le{" "}
              {lower(removing.label)} se réinstalle quand vous voulez.
            </p>
            <div className="cl-enginefigs">
              <div>
                <b>{gigabytes(removing.own_bytes)}</b>
                <span>libéré sur ce Mac</span>
              </div>
              <div>
                <b>{hourTime(other)}</b>
                <span>par heure, au lieu de {Math.round(removing.minutes_per_audio_hour)}</span>
              </div>
              {lost && (
                <div>
                  <b>Moins juste</b>
                  <span>{lower(lost)}</span>
                </div>
              )}
            </div>
            {refused && (
              <p className="cl-onb__error" role="alert">
                {refused}
              </p>
            )}
            <div className="cl-onb__actions cl-onb__actions--end">
              <Button
                label="Annuler"
                variant="ghost"
                isDisabled={working}
                onClick={() => setRemoving(null)}
              />
              <Button
                label="Retirer"
                variant="primary"
                isLoading={working}
                onClick={() =>
                  void act(async () => {
                    const done = await api.removeEngine(removing.profile);
                    keep(done.engines);
                    setKept(done.kept_environments);
                    setRemoving(null);
                  }, setRefused)
                }
              />
            </div>
          </div>
        )}
      </Dialog>
    </section>
  );
}


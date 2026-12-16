import { useEffect, useState } from "react";

/** What Coulisses.app, the published app in the Dock, gives the page (ADR 0040): its
 *  updates, run by Sparkle in the app itself, never by the service. Absent from the
 *  development app, from an app run from a repository and from a browser: the updates
 *  section then says so, and « Mettre à jour » never shows. */

export interface UpdatesState {
  /** Looks for a new version once a day (after the user's consent). */
  automatic: boolean;
  /** The last search, ISO 8601, or null if none yet. */
  lastCheck: string | null;
  /** A new version was found and waits for a click (ADR 0051): « Mettre à jour » in the
   *  sidebar. Set only once the page has announced that it shows it (`announceReminder`);
   *  otherwise Sparkle opens its own window, as before. It may stay true during a recording:
   *  the click is then refused by the app, said in French. */
  ready: boolean;
  /** The version waiting, as the app names it; null when it does not say. */
  version: string | null;
  /** Sparkle's window is to open or open for a version waiting long (ADR 0101): the app's
   *  window comes first, the engine's waits for it to close (ADR 0100). False when absent. */
  sparkleFirst: boolean;
}

/** The event the app sends on the page when its updates' state changes. */
export const UPDATES_CHANGED = "coulisses:mises-a-jour";

interface AppMessages {
  postMessage(message: { action: string; value?: boolean }): void;
}

interface AppWindow {
  coulissesApp?: {
    updates?: Partial<UpdatesState>;
    notifications?: string;
    systemAudio?: string;
  };
  webkit?: { messageHandlers?: { coulisses?: AppMessages } };
}

export interface Updates {
  state: UpdatesState;
  setAutomatic(on: boolean): void;
  checkNow(): void;
  /** Tells the app the page shows « Mettre à jour » (true), or no longer can (false). Once
   *  per mounting, never on each event: the app answers every message with the event. */
  announceReminder(on: boolean): void;
}

/** The app's updates, or null where there are none (see above). */
export function appUpdates(win: unknown = globalThis): Updates | null {
  const app = win as AppWindow;
  const given = app.coulissesApp?.updates;
  const messages = app.webkit?.messageHandlers?.coulisses;
  if (!given || !messages) return null;
  return {
    state: {
      automatic: given.automatic === true,
      lastCheck: typeof given.lastCheck === "string" ? given.lastCheck : null,
      ready: given.ready === true,
      version: typeof given.version === "string" && given.version ? given.version : null,
      sparkleFirst: given.sparkleFirst === true,
    },
    setAutomatic: (on) =>
      messages.postMessage({ action: "mises-a-jour-automatiques", value: on }),
    checkNow: () => messages.postMessage({ action: "rechercher-mises-a-jour" }),
    announceReminder: (on) =>
      messages.postMessage({ action: "rappel-mises-a-jour", value: on }),
  };
}

/** Whether a new version waits for a click, for a frame that stays mounted (ADR 0051): it
 *  announces the reminder once when mounted and withdraws it when unmounted, so a version
 *  found meanwhile is never shown nowhere; then it follows the app's event. */
export function useUpdateReady(): { ready: boolean; version: string | null } {
  const now = () => {
    const state = appUpdates()?.state;
    return { ready: state?.ready ?? false, version: state?.version ?? null };
  };
  const [ready, setReady] = useState(now);
  useEffect(() => {
    const read = () =>
      setReady((was) => {
        const is = now();
        return is.ready === was.ready && is.version === was.version ? was : is;
      });
    window.addEventListener(UPDATES_CHANGED, read);
    appUpdates()?.announceReminder(true);
    read();
    return () => {
      window.removeEventListener(UPDATES_CHANGED, read);
      appUpdates()?.announceReminder(false);
    };
  }, []);
  return ready;
}

/** Whether Sparkle's window comes first now (see `sparkleFirst`), following the app. */
export function useSparkleFirst(): boolean {
  const now = () => appUpdates()?.state.sparkleFirst ?? false;
  const [first, setFirst] = useState(now);
  useEffect(() => {
    const read = () => setFirst(now());
    window.addEventListener(UPDATES_CHANGED, read);
    read();
    return () => window.removeEventListener(UPDATES_CHANGED, read);
  }, []);
  return first;
}

/** The card that says a new version is ready shows once per version: set aside by
 *  « Plus tard », the cross or « Mettre à jour », it does not come back for that one. */
const CARD_KEY = "coulisses.carte-mise-a-jour";

// shortcut: while the app does not name the version, set aside for this launch only
// (sessionStorage); once it does (relay to Distribution), for that version for good.
// Storage blocked or full: the card is set aside for this page only, and shows again later.
function readSetAside(version: string | null): string | null {
  try {
    return (version ? window.localStorage : window.sessionStorage).getItem(CARD_KEY);
  } catch {
    return null;
  }
}

function writeSetAside(version: string | null, key: string): void {
  try {
    (version ? window.localStorage : window.sessionStorage).setItem(CARD_KEY, key);
  } catch {
    // See above: kept in the page's state only.
  }
}

export function cardDue(ready: boolean, version: string | null, setAside: string | null): boolean {
  return ready && setAside !== (version ?? "?");
}

export function useUpdateCard(
  ready: boolean,
  version: string | null,
): { shown: boolean; setAside: () => void } {
  const [setAsideAs, setSetAsideAs] = useState(() => readSetAside(version));
  useEffect(() => setSetAsideAs(readSetAside(version)), [version]);
  return {
    shown: cardDue(ready, version, setAsideAs),
    setAside: () => {
      const key = version ?? "?";
      writeSetAside(version, key);
      setSetAsideAs(key);
    },
  };
}

/** Whether macOS lets the app in the Dock show its notifications (the recording's alerts,
 *  ADR 0054): `unknown` until macOS has asked. Null where there is no app (a browser), or
 *  for a value the page does not know: nothing is guessed. */
export type NotificationsState = "allowed" | "denied" | "unknown";

export function appNotifications(win: unknown = globalThis): NotificationsState | null {
  const given = (win as AppWindow).coulissesApp?.notifications;
  return given === "allowed" || given === "denied" || given === "unknown" ? given : null;
}

/** The same, followed while the page is open (the app sends its event on each change). */
export function useAppNotifications(): NotificationsState | null {
  const [state, setState] = useState(() => appNotifications());
  useEffect(() => {
    const read = () => setState(appNotifications());
    window.addEventListener(UPDATES_CHANGED, read);
    return () => window.removeEventListener(UPDATES_CHANGED, read);
  }, []);
  return state;
}

/** Whether macOS lets the app in the Dock record the computer's sound (ADR 0077): read by the
 *  app at launch and when it comes to the front. `unknown` until macOS has asked, or when
 *  the app cannot tell. Null where there is no app (a browser), or for a value the page
 *  does not know: nothing is guessed. */
export type SystemAudioState = "allowed" | "denied" | "unknown";

export function appSystemAudio(win: unknown = globalThis): SystemAudioState | null {
  const given = (win as AppWindow).coulissesApp?.systemAudio;
  return given === "allowed" || given === "denied" || given === "unknown" ? given : null;
}

/** « Autoriser »: the app asks macOS if it has not yet, else opens System Settings. */
export function requestSystemAudio(win: unknown = globalThis): void {
  (win as AppWindow).webkit?.messageHandlers?.coulisses?.postMessage({
    action: "demander-son-ordinateur",
  });
}

/** The same, followed while the page is open (the app sends its event on each change). */
export function useSystemAudio(): SystemAudioState | null {
  const [state, setState] = useState(() => appSystemAudio());
  useEffect(() => {
    const read = () => setState(appSystemAudio());
    window.addEventListener(UPDATES_CHANGED, read);
    return () => window.removeEventListener(UPDATES_CHANGED, read);
  }, []);
  return state;
}

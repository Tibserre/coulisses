import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { api, type Project, type Session } from "./api.ts";
import { moveBack, movedText } from "./library.ts";

/** Puts sessions in a project, or « Sans projet » (null); said, and undone from there. */
export type MoveSessions = (ids: string[], projectId: number | null, newName?: string) => Promise<void>;

/** Puts sessions in a project (null: « Sans projet »), then says it with « Annuler », which
 *  puts them back where they were, one origin at a time. ⌘Z does it too while the message shows,
 *  except on a session's page, where ⌘Z undoes the corrections. Throws when refused. */
export function useMoveSessions(
  sessions: Session[],
  projects: Project[],
  keys: boolean,
  refresh: () => Promise<void>,
  onError: (message: string) => void,
) {
  const toast = useToast();
  const [undo, setUndo] = useState<(() => void) | null>(null);
  const hide = useRef<() => void>(() => undefined);

  const move = useCallback(
    async (ids: string[], to: number | null, newName?: string) => {
      const back = moveBack(sessions, ids, to);
      if (!back.length) return;
      await api.moveSessions(ids, to);
      let done = false;
      const takeBack = async () => {
        if (done) return; // the button, then ⌘Z
        done = true;
        hide.current();
        try {
          for (const [from, moved] of back) await api.moveSessions(moved, from);
        } catch (e) {
          onError(`Le déplacement n'est pas annulé, ou pas entièrement : ${(e as Error).message}`);
        }
        await refresh();
      };
      setUndo(() => () => void takeBack());
      hide.current = toast({
        uniqueID: "seances-deplacees",
        body: movedText(ids.length, newName ?? projects.find((p) => p.id === to)?.name ?? null),
        autoHideDuration: 10_000,
        endContent: <Button size="sm" variant="ghost" label="Annuler" onClick={() => void takeBack()} />,
        onHide: () => setUndo(null),
      });
    },
    [sessions, projects, refresh, onError, toast],
  );

  useEffect(() => {
    if (!undo || !keys) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
      if ((e.target as Element | null)?.closest?.("input:not([type=checkbox]), textarea, [contenteditable]")) return;
      e.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, keys]);

  return move;
}

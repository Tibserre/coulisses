import { useEffect, useState, type ReactNode } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { api, type Session } from "../api.ts";
import { libraryChanged, sessionHref } from "../library.ts";
import { leaveMessage } from "../retention.ts";

export type Asking = "audio" | "session" | "stop" | null;

type MenuRow = { label: string; items?: { label: string; onClick: () => void }[]; onClick?: () => void };

/** The session's own options (spec §7.10): keep its audio, delete its audio, delete it
 *  entirely (its processing stopped first, ADR 0070), stop its processing. Each is
 *  confirmed, saying what is lost for good. */
export function SessionMenu({
  session,
  label = "Options de la séance",
  icon,
  lead = [],
  brief = false,
  onChanged,
  onError,
  onIncomplete,
  onDone,
  onVersions,
  onRerun,
  request,
  onRequestRead,
}: {
  session: Session;
  label?: string;
  /** The trigger's icon (the column's are vertical dots). */
  icon?: ReactNode;
  /** Rows above the others (the column's « Ranger dans un projet »). */
  lead?: MenuRow[];
  /** Only keeping the audio and deleting the session (the column). */
  brief?: boolean;
  /** A confirmation asked from elsewhere on the page (« Arrêter le traitement »,
   *  « Supprimer la séance… » under a stopped processing): the same windows. */
  request?: Asking;
  onRequestRead?: () => void;
  /** Opens « Refaire le traitement ». */
  onRerun?: () => void;
  /** Opens « Versions » (ADR 0062, 0066). */
  onVersions?: () => void;
  onChanged: (session: Session) => void;
  onError: (message: string) => void;
  /** Done in Coulisses, but something stayed on the disk. */
  onIncomplete: (message: string) => void;
  /** Done, said in passing (a stop asked). */
  onDone?: (message: string) => void;
}) {
  const [asking, setAsking] = useState<Asking>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    if (!request) return;
    setAsking(request);
    onRequestRead?.();
  }, [request, onRequestRead]);
  const processing =
    session.job_state === "queued" || session.job_state === "running";
  const removed = session.audio.state === "removed";
  const kept = session.audio.state === "kept";

  const run = (action: () => Promise<void>) => async () => {
    setWorking(true);
    try {
      await action();
      setAsking(null);
    } catch (e) {
      setAsking(null);
      onError((e as Error).message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <>
      <MoreMenu
        label={label}
        icon={icon}
        size={brief ? "sm" : undefined}
        alignment="end"
        items={[
          ...lead,
          ...(removed
            ? []
            : [
                {
                  // Short: the rule (kept from the purge, or purged after a notice) is said in
                  // the Réglages; a purge always comes with a notice first (ADR 0029).
                  label: kept ? "Ne plus garder l'audio" : "Garder l'audio",
                  onClick: () =>
                    void run(async () =>
                      onChanged(await api.keepAudio(session.id, !kept)),
                    )(),
                },
                ...(brief
                  ? []
                  : [
                      {
                        label: "Supprimer l'audio…",
                        onClick: () => setAsking("audio"),
                      },
                    ]),
              ]),
          ...(onRerun && !removed
            ? [{ label: "Refaire le traitement…", onClick: onRerun }]
            : []),
          ...(onVersions ? [{ label: "Versions…", onClick: onVersions }] : []),
          ...(processing && !brief
            ? [{ label: "Arrêter le traitement…", onClick: () => setAsking("stop") }]
            : []),
          { type: "divider" as const },
          {
            label: "Supprimer la séance…",
            variant: "destructive" as const,
            onClick: () => setAsking("session"),
          },
        ]}
      />
      <AlertDialog
        isOpen={asking === "audio"}
        onOpenChange={(open) => !open && setAsking(null)}
        title="Supprimer l'audio ?"
        description="Le fichier audio est supprimé définitivement. La transcription, les noms, les corrections, les notes et les résumés restent ; on ne pourra plus réécouter la séance ni refaire la transcription ou la séparation des voix."
        actionLabel="Supprimer l'audio"
        cancelLabel="Annuler"
        isActionLoading={working}
        onAction={run(async () => {
          const { session: next, problems } = await api.removeAudio(session.id);
          onChanged(next);
          if (problems.length)
            onIncomplete(
              `L'audio est supprimé de Coulisses, mais pas entièrement du disque : ${problems.join(" ; ")}.`,
            );
        })}
      />
      <AlertDialog
        isOpen={asking === "session"}
        onOpenChange={(open) => !open && setAsking(null)}
        title="Supprimer la séance ?"
        description={`${processing ? "Son traitement est arrêté d'abord. " : ""}Tout est supprimé définitivement : l'audio, la transcription, vos corrections, les notes, les chapitres et les résumés, y compris dans les sauvegardes de la base. Seule une trace reste dans le journal des suppressions : la date et la taille des fichiers, sans aucun texte.`}
        actionLabel="Supprimer la séance"
        cancelLabel="Annuler"
        isActionLoading={working}
        onAction={run(async () => {
          const { problems } = await api.deleteSession(session.id);
          libraryChanged();
          const left = problems.length
            ? `La séance est supprimée de Coulisses, mais pas entièrement du disque : ${problems.join(" ; ")}.`
            : null;
          // Away from it only if it was open (deleted from the column, the page stays and
          // says at once what stayed on the disk).
          if (window.location.hash.startsWith(sessionHref(session.id))) {
            if (left) leaveMessage(left);
            // Straight to the page of its space; the alerts of the top bar say the message (ADR 0106).
            window.location.hash = `#/espaces/${session.space_id}`;
          } else if (left) onIncomplete(left);
        })}
      />
      <AlertDialog
        isOpen={asking === "stop"}
        onOpenChange={(open) => !open && setAsking(null)}
        title="Arrêter le traitement ?"
        description="La transcription et la séparation des voix s'arrêtent. Ce qui est déjà fait est gardé : « Reprendre » relancera le reste. Rien n'est supprimé."
        actionLabel="Arrêter le traitement"
        cancelLabel="Continuer"
        isActionLoading={working}
        onAction={run(async () => {
          const next = await api.stopProcessing(session.id);
          onChanged(next);
          if (next.job_state === "running")
            onDone?.(
              "Arrêt en cours : il se fera à la fin de l'étape en cours.",
            );
        })}
      />
    </>
  );
}

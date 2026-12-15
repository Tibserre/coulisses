import { useEffect, useState } from "react";
import { api, type PurgeAnnouncement } from "../api.ts";
import { formatDate, plural } from "../format.ts";
import { formatDay } from "../retention.ts";

export type PurgeAlert = { status: "error" | "warning"; title: string; description: string };

/** Purges announced and not done yet (spec §7.10), said in the alerts of the top bar until
 *  each session is kept, extended or purged. The macOS notification says it once; this
 *  stays. Null when nothing is coming and nothing went wrong reading it. */
export function usePurgeAlert(): PurgeAlert | null {
  const [coming, setComing] = useState<PurgeAnnouncement[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  useEffect(() => {
    const load = () =>
      api.retention().then(
        (r) => {
          setComing(r.coming);
          setProblems(r.problems);
        },
        (e: Error) => setProblems([`Les suppressions à venir n'ont pas pu être lues : ${e.message}`]),
      );
    load();
    // Checked by the service every hour; read again every 10 minutes and on return.
    const timer = window.setInterval(load, 10 * 60 * 1000);
    window.addEventListener("focus", load);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, []);
  if (!coming.length && !problems.length) return null;
  if (!coming.length)
    return { status: "error", title: "Conservation de l'audio", description: problems.join(" ") };
  const first = coming.reduce((a, b) => (a.purge_on < b.purge_on ? a : b));
  const name = (c: PurgeAnnouncement) => c.title ?? `Séance du ${formatDate(c.recorded_at).toLowerCase()}`;
  return {
    status: "warning",
    title:
      coming.length === 1
        ? `L'audio de « ${name(first)} » sera supprimé le ${formatDay(first.purge_on)}`
        : `L'audio de ${plural(coming.length, "séance", "séances")} sera bientôt supprimé, dès le ${formatDay(first.purge_on)}`,
    description: `Le texte, les noms et les résumés restent. Gardez l'audio ou prolongez s'il vous sert encore.${problems.length ? ` ${problems.join(" ")}` : ""}`,
  };
}

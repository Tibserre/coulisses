import { useEffect, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Popover } from "@astryxdesign/core/Popover";
import { TriangleAlert } from "lucide-react";
import type { AppInfo } from "../api.ts";
import { useDevMode } from "../devMode.ts";
import { plural } from "../format.ts";
import { takeMessage } from "../retention.ts";
import { usePurgeAlert } from "./PurgeBanner.tsx";

/** The service's own background errors (not a session's): each said in French, with its
 *  title; the technical detail in developer mode only. */
function backgroundErrors(info: AppInfo): [string, string, string | null][] {
  const all: [string, string | null, string | null][] = [
    ["Traitement des séances arrêté", info.loop_error, info.loop_error_detail],
    ["Séances en attente d'un modèle", info.waiting_release_error, info.waiting_release_error_detail],
    ["Rédaction en attente", info.writer_release_error, info.writer_release_error_detail],
  ];
  return all.filter((e): e is [string, string, string | null] => e[1] !== null);
}

/** What needs attention (ADR 0106), on every page: a button in the top bar, only while
 *  something is to be said, with how many; it opens a panel that says each. The service
 *  unreachable, its background errors, what to check since the last launch, a deletion left
 *  incomplete, the purges announced. */
export function AlertsButton({ info, error }: { info: AppInfo | null; error: string | null }) {
  const dev = useDevMode();
  const purge = usePurgeAlert();
  const [open, setOpen] = useState(false);
  // Left by a page that just deleted its session (what stayed on the disk): read on each
  // move, since the deletion moves away from the session; each kept until dismissed.
  const [messages, setMessages] = useState<{ id: string; text: string }[]>([]);
  useEffect(() => {
    const read = () => {
      const left = takeMessage();
      if (left) {
        setMessages((all) => [...all, { id: crypto.randomUUID(), text: left }]);
        setOpen(true);
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const alerts = [
    error && <Banner key="service" status="error" title="Le service ne répond pas" description={error} />,
    ...(info
      ? backgroundErrors(info).map(([title, said, detail]) => (
          <Banner key={title} status="error" title={title} description={dev && detail ? `${said} (${detail})` : said} />
        ))
      : []),
    ...messages.map(({ id, text }) => (
      <Banner
        key={id}
        status="warning"
        title="Suppression incomplète"
        description={text}
        isDismissable
        onDismiss={() => setMessages((all) => all.filter((m) => m.id !== id))}
      />
    )),
    info && info.recovery_problems.length > 0 && (
      <Banner key="recovery" status="warning" title="À vérifier depuis le dernier lancement" collapsible={false}>
        <ul className="cl-list">
          {info.recovery_problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </Banner>
    ),
    purge && (
      <Banner
        key="purge"
        status={purge.status}
        title={purge.title}
        description={purge.description}
        endContent={
          purge.status === "warning" ? (
            <Button
              size="sm"
              label="Voir"
              onClick={() => {
                setOpen(false);
                window.location.hash = "#/reglages?onglet=seances";
              }}
            />
          ) : undefined
        }
      />
    ),
  ].filter(Boolean);
  const label = alerts.length ? plural(alerts.length, "alerte", "alertes") : "";
  const failing = !!error || (info !== null && backgroundErrors(info).length > 0) || purge?.status === "error";
  return (
    <>
      {/* Always there: a live region only speaks when its text changes. */}
      <span className="cl-sr-only" aria-live="polite">
        {label}
      </span>
      {alerts.length > 0 && (
        <Popover
          isOpen={open}
          onOpenChange={setOpen}
          label="Alertes"
          placement="below"
          alignment="end"
          width={400}
          content={<div className="cl-alerts">{alerts}</div>}
        >
          <button type="button" className="cl-topbar__update" data-alert={failing ? "error" : "warning"} aria-label={`${label}, voir`}>
            <TriangleAlert size={16} strokeWidth={1.75} aria-hidden />
            {label}
          </button>
        </Popover>
      )}
    </>
  );
}

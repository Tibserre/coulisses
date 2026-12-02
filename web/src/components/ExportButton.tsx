import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Popover } from "@astryxdesign/core/Popover";
import {
  Check,
  Download,
  FileText,
  Folder,
  List,
  MessageSquareText,
} from "lucide-react";
import { api, ServiceError } from "../api.ts";
import {
  FIRST_CHOICE,
  exportedContent,
  readChoice,
  type ExportChoice as Choice,
} from "../exportChoice.ts";

const KEY = "coulisses.export";

function remembered(): Choice {
  try {
    return readChoice(window.localStorage.getItem(KEY));
  } catch {
    return FIRST_CHOICE;
  }
}

function remember(choice: Choice) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(choice));
  } catch {
    // Storage blocked: the first choice again next time.
  }
}

/** The file's name, its path's end (said whole, cut by an ellipsis only on screen). */
function fileName(path: string): string {
  return path.split("/").pop() ?? path;
}

/** Long enough to read the name, gone at the first click elsewhere before that. */
const DONE_MS = 6000;

type State =
  | { kind: "idle" }
  | { kind: "choosing" }
  | { kind: "busy" }
  | { kind: "done"; file: string };

/** « Exporter », top right of a session (ADR 0098): what, which format, where, then the file
 *  written and « Montrer dans le Finder ». The service writes it, or asks macOS where: the
 *  page knows it is written, and where, never guessed (P8). */
export function ExportButton({
  sessionId,
  summaryId,
  onError,
}: {
  sessionId: string;
  /** The summary shown in « Résumé », if it was opened; else the service takes the latest. */
  summaryId: number | null;
  onError: (message: string) => void;
}) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [choice, setChoice] = useState<Choice>(remembered);
  // The export folder, and whether a summary exists.
  const [folder, setFolder] = useState<string | null>(null);
  const [hasSummary, setHasSummary] = useState(true);
  const [existing, setExisting] = useState<string | null>(null);

  const read = useCallback(() => {
    void api.exportFolder().then(
      // Set but not there (a disk unplugged): still offered; the service says it is missing.
      (f) => setFolder(f.folder),
      (e: Error) => onError(e.message),
    );
    void api.generations(sessionId).then(
      (g) => setHasSummary(g.generations.some((x) => x.output !== null)),
      () => setHasSummary(true),
    );
  }, [sessionId, onError]);
  // Read ahead, so the panel opens as it is; again at each opening (a summary written since).
  useEffect(read, [read]);
  const open = () => {
    setState({ kind: "choosing" });
    read();
  };

  // No summary: the transcript alone (« Tout » and « Le résumé » are off).
  const content = exportedContent(choice.content, hasSummary);
  const where = folder ? choice.where : "ailleurs";

  const run = async (replace: boolean) => {
    setState({ kind: "busy" });
    try {
      const { fichier, resume } = await api.exportSession(sessionId, {
        contenu: content,
        format: choice.format,
        resume: content === "transcript" ? null : summaryId,
        ou: where,
        remplacer: replace,
      });
      // Null: macOS's window closed, nothing written; the button is itself again, silently.
      setState(fichier ? { kind: "done", file: fichier } : { kind: "idle" });
      // A summary asked and none could be read: the file has the transcript alone (P8).
      if (fichier && content !== "transcript" && resume === null)
        onError(
          content === "tout"
            ? "Le fichier ne contient pas de résumé : aucun n'a pu être lu. La transcription y est."
            : "Le fichier ne contient pas de résumé : aucun n'a pu être lu.",
        );
    } catch (e) {
      setState({ kind: "idle" });
      if (e instanceof ServiceError && e.status === 409) setExisting(e.message);
      else onError((e as Error).message);
    }
  };

  const doneFile = state.kind === "done" ? state.file : null;
  useEffect(() => {
    if (!doneFile) return;
    const timer = window.setTimeout(() => setState({ kind: "idle" }), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [doneFile]);

  const pick = (next: Partial<Choice>) => {
    const value = { ...choice, ...next };
    setChoice(value);
    remember(value);
  };

  const busy = state.kind === "busy";
  return (
    <span className="cl-export">
      <Popover
        isOpen={state.kind === "choosing" || state.kind === "done"}
        onOpenChange={(isOpen) => {
          // Opened by the button only from rest: « Exporté » showing is not a new choice.
          if (isOpen) {
            if (state.kind === "idle") open();
          } else if (state.kind !== "busy") setState({ kind: "idle" });
        }}
        isEnabled={!busy}
        label={doneFile ? "Exporté" : "Exporter"}
        placement="below"
        alignment="end"
        width={doneFile ? 340 : 420}
        padding={0}
        isModal={!doneFile}
        content={
          doneFile ? (
            <Exported file={doneFile} onError={onError} />
          ) : (
            <div className="cl-export__sheet">
              <h2 className="cl-export__title">Exporter</h2>
              <Choices
                label="Ce qui est exporté"
                className="cl-export__tiles"
                value={content}
                onPick={(c) => pick({ content: c })}
                options={[
                  {
                    value: "tout",
                    off: !hasSummary,
                    body: (
                      <>
                        <i>
                          <List size={20} strokeWidth={1.75} aria-hidden />
                          <MessageSquareText
                            size={20}
                            strokeWidth={1.75}
                            aria-hidden
                          />
                        </i>
                        Tout
                      </>
                    ),
                  },
                  {
                    value: "resume",
                    off: !hasSummary,
                    body: (
                      <>
                        <i>
                          <List size={20} strokeWidth={1.75} aria-hidden />
                        </i>
                        Le résumé
                      </>
                    ),
                  },
                  {
                    value: "transcript",
                    body: (
                      <>
                        <i>
                          <MessageSquareText
                            size={20}
                            strokeWidth={1.75}
                            aria-hidden
                          />
                        </i>
                        La transcription
                      </>
                    ),
                  },
                ]}
              />
              <div className="cl-export__field">
                <b>Format</b>
                <Choices
                  label="Format"
                  className="cl-export__seg"
                  value={choice.format}
                  onPick={(f) => pick({ format: f })}
                  options={[
                    { value: "docx", body: "Word" },
                    { value: "pdf", body: "PDF" },
                    { value: "md", body: "Markdown" },
                  ]}
                />
              </div>
              {folder && (
                <div className="cl-export__field">
                  <b>Où</b>
                  <Choices
                    label="Où"
                    className="cl-export__seg"
                    value={where}
                    onPick={(w) => pick({ where: w })}
                    options={[
                      {
                        value: "dossier",
                        body: (
                          <>
                            <Folder size={15} strokeWidth={1.75} aria-hidden />
                            {fileName(folder)}
                          </>
                        ),
                      },
                      { value: "ailleurs", body: "Ailleurs…" },
                    ]}
                  />
                </div>
              )}
              <div className="cl-export__go">
                <button
                  type="button"
                  className="cl-export__primary"
                  onClick={() => void run(false)}
                >
                  Exporter
                </button>
              </div>
            </div>
          )
        }
      >
        {(trigger) => (
          <button
            {...trigger}
            type="button"
            className="cl-export__button"
            data-open={state.kind === "choosing" || undefined}
            aria-busy={busy || undefined}
            disabled={busy}
          >
            {busy ? (
              <i className="cl-export__ring" aria-hidden />
            ) : doneFile ? (
              <Check size={15} strokeWidth={2.25} aria-hidden />
            ) : (
              <Download size={15} strokeWidth={1.75} aria-hidden />
            )}
            {doneFile ? "Exporté" : "Exporter"}
          </button>
        )}
      </Popover>
      <AlertDialog
        isOpen={existing !== null}
        onOpenChange={(isOpen) => !isOpen && setExisting(null)}
        title="Remplacer le fichier ?"
        description={`${existing ?? ""} Si vous l'aviez modifié à la main, ces modifications seront perdues.`}
        actionLabel="Remplacer"
        cancelLabel="Annuler"
        onAction={() => {
          setExisting(null);
          void run(true);
        }}
      />
    </span>
  );
}

/** After: the file written, and the Finder on it. */
function Exported({
  file,
  onError,
}: {
  file: string;
  onError: (message: string) => void;
}) {
  return (
    <div className="cl-export__done" role="status">
      <div className="cl-export__file">
        <FileText size={18} strokeWidth={1.75} aria-hidden />
        <span title={file}>{fileName(file)}</span>
      </div>
      <div>
        <button
          type="button"
          className="cl-export__finder"
          onClick={() =>
            void api.revealFile(file).catch((e: Error) => onError(e.message))
          }
        >
          Montrer dans le Finder
        </button>
      </div>
    </div>
  );
}

/** One choice of a few, as a radio group: one in the tab order, the arrows go from one to
 *  the next (as « Refaire le traitement »). An option off is skipped. */
function Choices<T extends string>({
  label,
  className,
  value,
  onPick,
  options,
}: {
  label: string;
  className: string;
  value: T;
  onPick: (value: T) => void;
  options: { value: T; body: ReactNode; off?: boolean }[];
}) {
  const group = useRef<HTMLDivElement>(null);
  const on = options.filter((o) => !o.off);
  return (
    <div ref={group} className={className} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={o.off}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onPick(o.value)}
          onKeyDown={(e) => {
            const step =
              e.key === "ArrowRight" || e.key === "ArrowDown"
                ? 1
                : e.key === "ArrowLeft" || e.key === "ArrowUp"
                  ? -1
                  : 0;
            if (!step) return;
            e.preventDefault();
            const at = on.findIndex((x) => x.value === value);
            const next = on[(at + step + on.length) % on.length];
            onPick(next.value);
            const index = options.indexOf(next);
            group.current?.querySelectorAll("button")[index]?.focus();
          }}
        >
          {o.body}
        </button>
      ))}
    </div>
  );
}

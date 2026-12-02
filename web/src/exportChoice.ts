/** What « Exporter » exports (ADR 0098), as remembered from one time to the next: only the
 *  values the service knows are kept, anything else gives the first choice back. */
import type { ExportContent, ExportFormat } from "./api.ts";

export interface ExportChoice {
  content: ExportContent;
  format: ExportFormat;
  /** To the export folder when one is set; else macOS asks where. */
  where: "dossier" | "ailleurs";
}

export const FIRST_CHOICE: ExportChoice = { content: "tout", format: "docx", where: "dossier" };

const CONTENTS: readonly ExportContent[] = ["tout", "resume", "transcript"];
const FORMATS: readonly ExportFormat[] = ["docx", "pdf", "md"];
const WHERE: readonly ExportChoice["where"][] = ["dossier", "ailleurs"];

function one<T extends string>(known: readonly T[], value: unknown, first: T): T {
  return known.includes(value as T) ? (value as T) : first;
}

/** The choice stored (JSON, maybe old or damaged), each part checked. */
export function readChoice(stored: string | null): ExportChoice {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(stored ?? "{}");
    if (parsed && typeof parsed === "object") raw = parsed as Record<string, unknown>;
  } catch {
    // Damaged: the first choice.
  }
  return {
    content: one(CONTENTS, raw.content, FIRST_CHOICE.content),
    format: one(FORMATS, raw.format, FIRST_CHOICE.format),
    where: one(WHERE, raw.where, FIRST_CHOICE.where),
  };
}

/** What leaves: without a summary, the transcript alone. */
export function exportedContent(choice: ExportContent, hasSummary: boolean): ExportContent {
  return hasSummary ? choice : "transcript";
}

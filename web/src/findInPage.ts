/** ⌘F, the search in the page open: what a text holds of what is sought, case and
 *  accents ignored; and, apart, the near words (a typo, a word heard wrong). */

/** A piece of a text, by its characters: [start, end). */
export interface Span {
  start: number;
  end: number;
}

/** A text folded for comparison, and where each folded character comes from. */
function fold(text: string): { folded: string; from: number[] } {
  let folded = "";
  const from: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i].normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("fr");
    folded += c;
    for (let k = 0; k < c.length; k++) from.push(i);
  }
  from.push(text.length);
  return { folded, from };
}

const bare = (s: string) => fold(s).folded;

/** Every place the text holds what is sought, one after the other, never overlapping. */
export function findExact(text: string, query: string): Span[] {
  const q = bare(query.trim());
  if (!q) return [];
  const { folded, from } = fold(text);
  const found: Span[] = [];
  for (let at = folded.indexOf(q); at >= 0; at = folded.indexOf(q, at + q.length)) {
    let end = from[at + q.length - 1] + 1;
    while (end < text.length && /\p{M}/u.test(text[end])) end++; // its accent goes with it
    found.push({ start: from[at], end });
  }
  return found;
}

/** Edits from one to the other (a letter added, dropped, changed, or two swapped). */
export function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/** How far a word may be from what is sought and still be near: nothing under four
 *  letters (too many words would come), one edit up to six, two beyond. */
function allowed(length: number): number {
  return length < 4 ? 0 : length <= 6 ? 1 : 2;
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

/** The words of the text as many as sought, side by side, close to it without being it. */
export function findNear(text: string, query: string): Span[] {
  const q = bare(query.trim()).replace(/\s+/g, " ");
  const most = allowed(q.length);
  if (most === 0) return [];
  const size = q.split(" ").length;
  const words = [...text.matchAll(WORD)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  const found: Span[] = [];
  for (let i = 0; i + size <= words.length; i++) {
    const span = { start: words[i].start, end: words[i + size - 1].end };
    const candidate = bare(text.slice(span.start, span.end)).replace(/\s+/g, " ");
    if (candidate.includes(q)) continue; // found exactly already
    const d = distance(candidate, q);
    if (d > 0 && d <= most) {
      found.push(span);
      i += size - 1;
    }
  }
  return found;
}

/** The text with this piece replaced. */
export function replaceSpan(text: string, span: Span, by: string): string {
  return text.slice(0, span.start) + by + text.slice(span.end);
}

/** The text with all these pieces replaced, from the last so that the others hold. */
export function replaceAll(text: string, spans: Span[], by: string): string {
  return [...spans].sort((a, b) => b.start - a.start).reduce((t, s) => replaceSpan(t, s, by), text);
}

/** « Tout remplacer »: each line once, all its places replaced; lines put back (keys
 *  starting with « r », not corrected) and lines the replacement leaves as they were are
 *  left out. */
export function replaceEverywhere(
  found: { key: string; span: Span }[],
  texts: ReadonlyMap<string, string>,
  by: string,
): { key: string; text: string }[] {
  const byKey = new Map<string, Span[]>();
  for (const f of found) if (!f.key.startsWith("r")) byKey.set(f.key, [...(byKey.get(f.key) ?? []), f.span]);
  return [...byKey].flatMap(([key, spans]) => {
    const text = texts.get(key);
    if (text === undefined) return [];
    const changed = replaceAll(text, spans, by);
    return changed === text ? [] : [{ key, text: changed }];
  });
}

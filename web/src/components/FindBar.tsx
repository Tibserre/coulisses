import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ChevronLeft, ChevronRight, CornerDownRight, ReplaceAll, Search, X } from "lucide-react";
import { findExact, findNear, replaceEverywhere, replaceSpan, type Span } from "../findInPage.ts";

/** A piece of the page that can be searched: drawn in an element marked
 *  `data-find-key={key}`, whose text is exactly `text`. */
export interface Findable {
  key: string;
  text: string;
}

export interface Found {
  key: string;
  span: Span;
}

/** The pieces of a page drawn whole (not virtualised): the blocks of text shown, buttons
 *  and menus left out, marked so that they can be painted. */
export function blocksOf(root: HTMLElement | null): Findable[] {
  if (!root) return [];
  for (const el of root.querySelectorAll<HTMLElement>("[data-find-key]")) delete el.dataset.findKey;
  const blocks = new Set<HTMLElement>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.textContent?.trim() || !parent || parent.closest("button, [role=menu], [role=dialog]")) continue;
    const block = parent.closest<HTMLElement>("p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, div");
    if (block && root.contains(block) && block.checkVisibility()) blocks.add(block);
  }
  // shortcut: a block holding another is searched in the inner one only, its own loose
  // text left out; enough for summaries (Markdown blocks), to revisit for richer pages.
  const inner = [...blocks].filter((el) => ![...blocks].some((o) => o !== el && el.contains(o)));
  return inner.map((el, i) => {
    el.dataset.findKey = `b${i}`;
    return { key: `b${i}`, text: el.textContent ?? "" };
  });
}

/** A DOM range over these characters of an element's text. */
function rangeIn(el: HTMLElement, span: Span): Range | null {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let seen = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (!started && span.start <= seen + length) {
      range.setStart(node, span.start - seen);
      started = true;
    }
    if (started && span.end <= seen + length) {
      range.setEnd(node, span.end - seen);
      return range;
    }
    seen += length;
  }
  return null;
}

const NAMES = ["cl-find", "cl-find-near", "cl-find-current"] as const;

/** Paints what was found among the elements drawn now (CSS highlights: the text and its
 *  editing are left as they are): the exact places pale brick, the near words dotted,
 *  the one in progress brick. */
function paint(root: HTMLElement, found: Found[], current: Found | null, near: boolean) {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  const all: Range[] = [];
  let mine: Range | null = null;
  const byKey = new Map<string, Found[]>();
  for (const f of found) byKey.set(f.key, [...(byKey.get(f.key) ?? []), f]);
  for (const el of root.querySelectorAll<HTMLElement>("[data-find-key]")) {
    for (const f of byKey.get(el.dataset.findKey!) ?? []) {
      const range = rangeIn(el, f.span);
      if (!range) continue;
      if (f === current) mine = range;
      else all.push(range);
    }
  }
  unpaint();
  CSS.highlights.set(near ? "cl-find-near" : "cl-find", new Highlight(...all));
  if (mine) CSS.highlights.set("cl-find-current", new Highlight(mine));
}

function unpaint() {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  for (const name of NAMES) CSS.highlights.delete(name);
}

/** ⌘F: the search in the page open (the top bar searches every session). Case and accents
 *  ignored; the near words (a typo, a word heard wrong) apart, replaced one by one only. */
export function FindBar({
  root,
  pieces,
  reveal,
  replace,
  replaceMany,
  onUndo,
  onClose,
  request,
  placeholder,
}: {
  /** Says what is searched: « Chercher dans la transcription ». */
  placeholder: string;
  /** Where the pieces are drawn. */
  root: RefObject<HTMLElement | null>;
  /** What can be searched; absent, the blocks of text drawn under `root`. */
  pieces?: Findable[];
  /** Brings a piece into view (unfolds its chapter, scrolls to it). */
  reveal: (key: string) => void;
  /** Writes a line's new text, as a correction; absent where nothing is replaced. Lines
   *  put back (keys starting with « r ») are not corrected: never replaced. */
  replace?: (key: string, text: string) => Promise<void>;
  /** Writes several lines' new texts as one correction (« Tout remplacer »). */
  replaceMany?: (lines: Findable[]) => Promise<void>;
  /** ⌘Z (⇧⌘Z) once something was replaced: undoes (redoes) the correction, not the typing. */
  onUndo: (redo: boolean) => void;
  onClose: () => void;
  /** Changes at each ⌘F: the field takes the cursor again. */
  request: number;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [near, setNear] = useState(false);
  const [at, setAt] = useState(0);
  const [replacing, setReplacing] = useState(false);
  const [by, setBy] = useState("");
  const [busy, setBusy] = useState(false);
  // Something was replaced since the last typing: ⌘Z goes to the corrections.
  const [replaced, setReplaced] = useState(false);
  // Just after « Tout remplacer »: how many places, and the lines changed (painted pale).
  const [done, setDone] = useState<{ count: number; keys: Set<string> } | null>(null);
  // Closed, the cursor goes back where it was (the reading's shortcuts answer again).
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = () => {
    onClose();
    opener?.focus();
  };
  const undoKey = (e: KeyboardEvent) => {
    if (replaced && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      onUndo(e.shiftKey);
      setDone(null);
      return true;
    }
    return false;
  };

  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [request]);

  // A page drawn whole is read from the screen, again whenever it changes.
  const [drawn, setDrawn] = useState<Findable[]>([]);
  useEffect(() => {
    const el = root.current;
    if (pieces || !el) return;
    setDrawn(blocksOf(el));
    const observer = new MutationObserver(() => setDrawn(blocksOf(el)));
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [pieces, root]);
  const items = pieces ?? drawn;
  const texts = useMemo(() => new Map(items.map((p) => [p.key, p.text])), [items]);
  const { exact, nearby } = useMemo(() => {
    const exact: Found[] = [];
    const nearby: Found[] = [];
    if (query.trim())
      for (const p of items) {
        for (const span of findExact(p.text, query)) exact.push({ key: p.key, span });
        for (const span of findNear(p.text, query)) nearby.push({ key: p.key, span });
      }
    return { exact, nearby };
  }, [items, query]);
  const list = near && nearby.length > 0 ? nearby : exact;
  const index = Math.min(at, Math.max(list.length - 1, 0));
  const current = list[index] ?? null;

  // After « Tout remplacer », the words written stay marked, none in progress.
  const painted = useMemo(
    () =>
      done
        ? items
            .filter((p) => done.keys.has(p.key))
            .flatMap((p) => findExact(p.text, by).map((span) => ({ key: p.key, span })))
        : list,
    [done, items, by, list],
  );
  const shownNear = !done && list === nearby && nearby.length > 0;
  const lit = done ? null : current;
  // Painted again whenever lines are drawn (the transcript draws only those in view).
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    paint(el, painted, lit, shownNear);
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => paint(el, painted, lit, shownNear));
    });
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [root, painted, lit, shownNear]);
  useEffect(() => unpaint, []);

  const go = (step: number) => {
    if (list.length === 0 || done) return;
    const next = (index + step + list.length) % list.length;
    setAt(next);
    reveal(list[next].key);
  };

  const replaceable = replace && current && !current.key.startsWith("r");
  const replaceOne = async () => {
    const text = current && texts.get(current.key);
    if (!replace || !replaceable || busy || text === undefined) return;
    setBusy(true);
    try {
      await replace(current.key, replaceSpan(text, current.span, by));
      setReplaced(true);
      // The next one takes its place in the list: the same index shows it.
    } catch {
      // Refused: said by the page.
    } finally {
      setBusy(false);
    }
  };

  const changes = useMemo(() => replaceEverywhere(exact, texts, by), [exact, texts, by]);
  const replaceAllOf = async () => {
    if (!replaceMany || busy || changes.length === 0) return;
    setBusy(true);
    try {
      await replaceMany(changes);
      setReplaced(true);
      setDone({ count: exact.filter((f) => !f.key.startsWith("r")).length, keys: new Set(changes.map((c) => c.key)) });
    } catch {
      // Refused (nothing written): said by the page.
    } finally {
      setBusy(false);
    }
  };

  const counted = done
    ? `${done.count} remplacé${done.count > 1 ? "s" : ""}`
    : list.length === 0
      ? "Aucun résultat"
      : `${index + 1} sur ${list.length}`;
  const typed = () => {
    setReplaced(false);
    setDone(null);
  };
  const off = list.length === 0 || done !== null;

  return (
    <div className="cl-find" role="search" aria-label="Chercher dans la page">
      <div className="cl-find__row">
        <label className="cl-find__field">
          <Search size={15} strokeWidth={1.75} aria-hidden />
          <input
            ref={field}
            type="text"
            value={query}
            placeholder={placeholder}
            aria-label={placeholder}
            onChange={(e) => {
              typed();
              setQuery(e.target.value);
              setAt(0);
              setNear(false);
            }}
            onKeyDown={(e) => {
              if (undoKey(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                go(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
                e.preventDefault();
                close();
              }
            }}
          />
        </label>
        {query.trim() && (
          <span className="cl-find__count" data-said={done ? true : undefined} role="status">
            {counted}
          </span>
        )}
        {nearby.length > 0 && (
          <button
            type="button"
            className="cl-find__small"
            aria-pressed={near}
            onClick={() => {
              setNear((n) => !n);
              setAt(0);
              setDone(null);
            }}
          >
            {`${nearby.length} mot${nearby.length > 1 ? "s" : ""} proche${nearby.length > 1 ? "s" : ""}`}
          </button>
        )}
        <button type="button" className="cl-find__square" aria-label="Résultat précédent (⇧ Entrée)" title="Résultat précédent (⇧ Entrée)" disabled={off} onClick={() => go(-1)}>
          <ChevronLeft size={16} strokeWidth={1.75} />
        </button>
        <button type="button" className="cl-find__square" aria-label="Résultat suivant (Entrée)" title="Résultat suivant (Entrée)" disabled={off} onClick={() => go(1)}>
          <ChevronRight size={16} strokeWidth={1.75} />
        </button>
        {replace && (
          <button
            type="button"
            className="cl-find__square"
            aria-label="Afficher le remplacement"
            title="Remplacer…"
            aria-pressed={replacing}
            onClick={() => setReplacing((r) => !r)}
          >
            <ReplaceAll size={16} strokeWidth={1.75} />
          </button>
        )}
        <button type="button" className="cl-find__square" aria-label="Fermer la recherche (Échap)" title="Fermer la recherche (Échap)" onClick={close}>
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
      {replace && replacing && (
        <div className="cl-find__row">
          <label className="cl-find__field">
            <CornerDownRight size={15} strokeWidth={1.75} aria-hidden />
            <input
              type="text"
              value={by}
              placeholder="Remplacer par"
              aria-label="Remplacer par"
              onKeyDown={(e) => {
                if (undoKey(e)) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void replaceOne();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  close();
                }
              }}
              onChange={(e) => {
                typed();
                setBy(e.target.value);
              }}
            />
          </label>
          {done ? (
            <button
              type="button"
              className="cl-find__small"
              onClick={() => {
                onUndo(false);
                setDone(null);
              }}
            >
              Annuler <kbd>⌘Z</kbd>
            </button>
          ) : (
            <>
              <button type="button" className="cl-find__small" disabled={!replaceable || busy} onClick={() => void replaceOne()}>
                Remplacer
              </button>
              {replaceMany && list === exact && (
                <button
                  type="button"
                  className="cl-find__small"
                  disabled={changes.length === 0 || busy}
                  onClick={() => void replaceAllOf()}
                >
                  Tout remplacer
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

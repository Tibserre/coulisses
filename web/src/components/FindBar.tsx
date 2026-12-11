import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ChevronDown, ChevronUp, Replace, Search, X } from "lucide-react";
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

/** Paints what was found among the elements drawn now (CSS highlights: the text and its
 *  editing are left as they are). */
function paint(root: HTMLElement, found: Found[], current: Found | null) {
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
  CSS.highlights.set("cl-find", new Highlight(...all));
  if (mine) CSS.highlights.set("cl-find-current", new Highlight(mine));
  else CSS.highlights.delete("cl-find-current");
}

function unpaint() {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  CSS.highlights.delete("cl-find");
  CSS.highlights.delete("cl-find-current");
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
}: {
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

  // Painted again whenever lines are drawn (the transcript draws only those in view).
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    paint(el, list, current);
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => paint(el, list, current));
    });
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [root, list, current]);
  useEffect(() => unpaint, []);

  const go = (step: number) => {
    if (list.length === 0) return;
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
    } catch {
      // Refused (nothing written): said by the page.
    } finally {
      setBusy(false);
    }
  };

  const counted =
    list.length === 0 ? "Aucun résultat" : `${index + 1} sur ${list.length}${list === nearby ? (list.length > 1 ? " mots proches" : " mot proche") : ""}`;

  return (
    <div className="cl-find cl-measure" role="search" aria-label="Chercher dans la page">
      <div className="cl-find__row">
        {replace && (
          <button
            type="button"
            className="cl-iconbtn"
            aria-label={replacing ? "Fermer le remplacement" : "Remplacer"}
            title={replacing ? "Fermer le remplacement" : "Remplacer"}
            aria-expanded={replacing}
            onClick={() => setReplacing((r) => !r)}
          >
            <Replace size={14} strokeWidth={1.75} />
          </button>
        )}
        <label className="cl-search__field cl-find__field">
          <Search size={15} strokeWidth={1.75} aria-hidden />
          <input
            ref={field}
            type="search"
            value={query}
            placeholder="Chercher dans la page"
            aria-label="Chercher dans la page"
            onChange={(e) => {
              setReplaced(false);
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
          {query.trim() && (
            <span className="cl-find__count" aria-live="polite">
              {counted}
            </span>
          )}
        </label>
        {nearby.length > 0 && (
          <button
            type="button"
            className="cl-find__near"
            aria-pressed={near}
            onClick={() => {
              setNear((n) => !n);
              setAt(0);
            }}
          >
            {near
              ? exact.length > 0
                ? `${exact.length} exact${exact.length > 1 ? "s" : ""}`
                : "Aucun exact"
              : `${nearby.length} mot${nearby.length > 1 ? "s" : ""} proche${nearby.length > 1 ? "s" : ""}`}
          </button>
        )}
        <button type="button" className="cl-iconbtn" aria-label="Précédent (⇧ Entrée)" title="Précédent (⇧ Entrée)" disabled={list.length === 0} onClick={() => go(-1)}>
          <ChevronUp size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className="cl-iconbtn" aria-label="Suivant (Entrée)" title="Suivant (Entrée)" disabled={list.length === 0} onClick={() => go(1)}>
          <ChevronDown size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className="cl-iconbtn" aria-label="Fermer (Échap)" title="Fermer (Échap)" onClick={close}>
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>
      {replace && replacing && (
        <div className="cl-find__row cl-find__replace">
          <label className="cl-search__field cl-find__field">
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
                setReplaced(false);
                setBy(e.target.value);
              }}
            />
          </label>
          <button type="button" className="cl-find__action" disabled={!replaceable || busy} onClick={() => void replaceOne()}>
            Remplacer
          </button>
          {replaceMany && list === exact && (
            <button
              type="button"
              className="cl-find__action"
              disabled={changes.length === 0 || busy}
              onClick={() => void replaceAllOf()}
            >
              Tout remplacer
            </button>
          )}
        </div>
      )}
    </div>
  );
}

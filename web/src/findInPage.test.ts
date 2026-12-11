import { test } from "node:test";
import assert from "node:assert/strict";
import { distance, findExact, findNear, replaceAll, replaceEverywhere, replaceSpan } from "./findInPage.ts";

const pieces = (text: string, spans: { start: number; end: number }[]) =>
  spans.map((s) => text.slice(s.start, s.end));

test("findExact ignores case and accents, and gives the original pieces", () => {
  const text = "Élodie entre. Puis elodie sort, ELODIE revient.";
  assert.deepEqual(pieces(text, findExact(text, "élodie")), ["Élodie", "elodie", "ELODIE"]);
  assert.deepEqual(findExact(text, "   "), []);
});

test("findExact keeps offsets right after a decomposed accent", () => {
  const text = "café puis café";
  assert.deepEqual(pieces(text, findExact(text, "cafe")), ["café", "café"]);
});

test("findExact never overlaps", () => {
  assert.equal(findExact("aaaa", "aa").length, 2);
});

test("distance counts a swap as one edit", () => {
  assert.equal(distance("matilde", "mathilde"), 1);
  assert.equal(distance("ab", "ba"), 1);
  assert.equal(distance("chat", "chat"), 0);
});

test("findNear finds words heard wrong, never the exact ones nor short words", () => {
  const text = "Mathilde parle, puis Matilde répond, Mathide aussi ; Matelas non.";
  assert.deepEqual(pieces(text, findNear(text, "Mathilde")), ["Matilde", "Mathide"]);
  assert.deepEqual(findNear("le la les", "les"), []);
});

test("findNear compares as many words as sought", () => {
  const text = "la scène du balcon, la scene du balkon";
  assert.deepEqual(pieces(text, findNear(text, "scène du balcon")), ["scene du balkon"]);
});

test("replaceSpan and replaceAll keep the rest of the text", () => {
  const text = "Matilde et Matilde";
  const spans = findExact(text, "matilde");
  assert.equal(replaceSpan(text, spans[1], "Mathilde"), "Matilde et Mathilde");
  assert.equal(replaceAll(text, spans, "Mathilde"), "Mathilde et Mathilde");
});

test("replaceEverywhere writes each line once, leaves out lines put back and unchanged ones", () => {
  const texts = new Map([
    ["3", "le quai et le quai"],
    ["r7", "un quai remis"],
    ["5", "QUAI"],
  ]);
  const found = [...texts].flatMap(([key, text]) => findExact(text, "quai").map((span) => ({ key, span })));
  assert.deepEqual(replaceEverywhere(found, texts, "QUAI"), [{ key: "3", text: "le QUAI et le QUAI" }]);
});

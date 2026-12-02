import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CHOICE, exportedContent, readChoice } from "./exportChoice.ts";

test("the export choice kept is read back, an unknown or damaged one gives the first", () => {
  assert.deepEqual(readChoice(null), FIRST_CHOICE);
  assert.deepEqual(readChoice("{pas du json"), FIRST_CHOICE);
  assert.deepEqual(readChoice('{"content":"resume","format":"pdf","where":"ailleurs"}'), {
    content: "resume",
    format: "pdf",
    where: "ailleurs",
  });
  assert.deepEqual(readChoice('{"content":"tout","format":"odt"}'), FIRST_CHOICE);
  assert.deepEqual(readChoice("[1]"), FIRST_CHOICE);
});

test("without a summary, the transcript alone leaves", () => {
  assert.equal(exportedContent("tout", false), "transcript");
  assert.equal(exportedContent("resume", true), "resume");
});

// Run with `npm test` (Node's own test runner, no extra dependency).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CorrectedView, Person, Speaker, Word } from "./api.ts";
import {
  changesChapters,
  editLabel,
  listedEdits,
  redoByLine,
  atPassage,
  putBackVoice,
  nearestLine,
  waveHeight,
  turnSeconds,
  namingLines,
  askFor,
  recognised,
  askedTogether,
  offerDue,
  whoAsk,
  hasVoice,
  whoOrder,
  voiceTurns,
  voicesToName,
  chaptersWriting,
  stripLayout,
  buildModel,
  phaseSpans,
  phaseOf,
  isDoubtful,
  wordTip,
  liveEditsKey,
  speakerTitle,
  toggleSelection,
  turnAt,
  wordAt,
  type TurnRow,
} from "./transcript.ts";

function word(text: string, start: number | null): Word {
  return {
    text,
    start,
    end: start == null ? null : start + 0.3,
    asr_confidence: null,
    uncertain: false,
    corrected: false,
    added: start == null,
    suggestion: null,
  };
}

function speaker(
  label: string,
  name: string,
  extra: Partial<Speaker> = {},
): Speaker {
  return {
    label,
    number: null,
    name,
    named: false,
    person_id: null,
    character: null,
    played_by: null,
    color_slot: null,
    seconds: 0,
    turns: 0,
    ...extra,
  };
}

const VIEW: CorrectedView = {
  run_id: "attribute-1",
  turns: [
    {
      index: 0,
      speaker: "7",
      start: 0.0,
      end: 0.9,
      edited: false,
      words: [word("bonjour", 0), word("à", 0.4), word("tous", 0.6)],
    },
    {
      index: 1,
      speaker: "2",
      start: 5.0,
      end: 6.1,
      edited: true,
      words: [word("oui", 5.0), word("sans", null), word("temps", 5.8)],
    },
    {
      index: 2,
      speaker: "7",
      start: 9.0,
      end: 9.3,
      edited: false,
      words: [word("encore", 9.0)],
    },
  ],
  speakers: [
    speaker("7", "Locuteur 1"),
    speaker("2", "Marie", { named: true, color_slot: 3 }),
  ],
  untranscribed: [{ start: 2.0, end: 4.0 }],
  edits: [],
  carryover: null,
  word_count: 7,
  timed_share: 6 / 7,
  phases: [],
  phases_run_id: null,
  phases_problem: null,
  markers: [],
  timed_notes: [],
  phases_by_markers: [],
};

/** The same, cut into two chapters: the first line, then the last two. */
const CHAPTERED: CorrectedView = {
  ...VIEW,
  phases: [
    {
      turn: 0,
      end_turn: 1,
      start: 0,
      end: 0.9,
      kind: "discussion",
      title: "Accueil",
      edited: false,
      marked: false,
    },
    {
      turn: 1,
      end_turn: 3,
      start: 5,
      end: 9.3,
      kind: "scene",
      title: "Le marché",
      edited: false,
      marked: false,
    },
  ],
  phases_run_id: "segment_phases-1",
};

test("each line carries its voice from the corrected view", () => {
  const model = buildModel(VIEW);
  const names = model.rows
    .filter((r): r is TurnRow => r.kind === "turn")
    .map((r) => r.speaker.name);
  assert.deepEqual(names, ["Locuteur 1", "Marie", "Locuteur 1"]);
});

test("an untranscribed stretch sits between the lines around it", () => {
  const kinds = buildModel(VIEW).rows.map((r) => r.kind);
  assert.deepEqual(kinds, ["turn", "untranscribed", "turn", "turn"]);
});

test("the line heard is the last one started, none in a long silence", () => {
  const model = buildModel(VIEW);
  assert.equal(turnAt(model, 0.5)?.turn.index, 0);
  assert.equal(turnAt(model, 5.2)?.turn.index, 1);
  assert.equal(turnAt(model, 3.5), null);
});

test("a word without a measured time is never the current word (P2)", () => {
  const row = buildModel(VIEW).rows[2] as TurnRow;
  assert.equal(row.turn.words[1].text, "sans");
  assert.equal(wordAt(row, 5.5), 0); // still "oui": "sans" has no time to be placed at
  assert.equal(wordAt(row, 5.9), 2);
});

test("a character shows who plays it", () => {
  assert.equal(
    speakerTitle(
      speaker("4", "Le marchand", { played_by: "Marie", named: true }),
    ),
    "Le marchand · joué par Marie",
  );
});

test("a click selects one line, Shift-click the whole range", () => {
  const order = [0, 1, 2, 3, 4];
  const one = toggleSelection(new Set(), order, 1, null);
  assert.deepEqual([...one], [1]);
  const range = toggleSelection(one, order, 3, 1);
  assert.deepEqual([...range].sort(), [1, 2, 3]);
  assert.deepEqual([...toggleSelection(range, order, 2, null)].sort(), [1, 3]);
});

test("the staleness key follows corrections, undo, redo and a new run", () => {
  const edit = (id: number, reverted = false) => ({
    id,
    kind: "edit_text",
    description: "",
    created_at: "",
    reverted,
    undone_by: null,
    redone: false,
    turn: 0,
    already: false,
  });
  const before = liveEditsKey({ run_id: "r1", edits: [edit(1)] });
  const corrected = liveEditsKey({ run_id: "r1", edits: [edit(1), edit(2)] });
  const undone = liveEditsKey({
    run_id: "r1",
    edits: [edit(1), edit(2, true)],
  });
  const redone = liveEditsKey({
    run_id: "r1",
    edits: [edit(1), edit(2, true), edit(4)],
  });
  const rerun = liveEditsKey({ run_id: "r2", edits: [edit(1)] });
  assert.notEqual(corrected, before);
  assert.equal(undone, before);
  assert.notEqual(undone, corrected);
  assert.notEqual(redone, corrected);
  assert.notEqual(rerun, before);
});

test("a word is underlined only when the transcription model doubted it (below 0.3)", () => {
  assert.equal(isDoubtful({ asr_confidence: 0.29 }), true);
  assert.equal(isDoubtful({ asr_confidence: 0.3 }), false);
  assert.equal(isDoubtful({ asr_confidence: null }), false); // runs before engine v1.4.0
  const tip = wordTip({ asr_confidence: 0.18, added: false, suggestion: null });
  assert.equal(tip?.kind, "confidence");
  assert.equal(tip?.percent, 18);
  assert.match(tip?.label ?? "", /^Le modèle doutait/);
  assert.equal(
    wordTip({ asr_confidence: 0.9, added: false, suggestion: null }),
    null,
  );
  assert.equal(
    wordTip({ asr_confidence: 0.1, added: false, suggestion: "Kathy" })?.kind,
    "suggestion",
  );
});

test("a heading opens each chapter, before its first line", () => {
  const rows = buildModel(CHAPTERED).rows.map((r) =>
    r.kind === "phase" ? `c${r.number}` : r.kind,
  );
  // The untranscribed stretch (2–4 s) ends the first chapter.
  assert.deepEqual(rows, ["c1", "turn", "untranscribed", "c2", "turn", "turn"]);
  const headings = buildModel(CHAPTERED).rows.filter((r) => r.kind === "phase");
  // Only the chapter that opens the session keeps its cut.
  assert.deepEqual(
    headings.map((r) => r.kind === "phase" && r.opensSession),
    [true, false],
  );
});

test("a folded chapter shows its heading only", () => {
  const rows = buildModel(CHAPTERED, new Set([1])).rows;
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["phase", "turn", "untranscribed", "phase"],
  );
  const folded = rows.at(-1);
  assert.ok(folded?.kind === "phase" && folded.folded);
  // The folded lines are still found by time (the page keeps the one heard open).
  assert.equal(turnAt(buildModel(CHAPTERED, new Set([1])), 9.1)?.turn.index, 2);
});

test("a line belongs to the chapter that covers it", () => {
  assert.equal(phaseOf(CHAPTERED.phases, 2)?.title, "Le marché");
  assert.equal(phaseOf(VIEW.phases, 2), null);
});

test("the strip gives each chapter its stretch, the last one to the end", () => {
  const spans = phaseSpans(CHAPTERED, 12);
  assert.deepEqual(
    spans.map((s) => [s.number, s.start, s.end]),
    [
      [1, 0, 5],
      [2, 5, 12],
    ],
  );
});

test("a chapter whose first line has no time starts at its first timed line", () => {
  const view: CorrectedView = {
    ...CHAPTERED,
    turns: CHAPTERED.turns.map((t) =>
      t.index === 1 ? { ...t, start: null } : t,
    ),
    phases: CHAPTERED.phases.map((p) =>
      p.turn === 1 ? { ...p, start: null } : p,
    ),
  };
  assert.deepEqual(
    phaseSpans(view, 12).map((s) => s.start),
    [0, 9],
  );
});

test("a new detection changes the summary's staleness key", () => {
  assert.notEqual(liveEditsKey(VIEW), liveEditsKey(CHAPTERED));
});

test("key moments and notes from the recording sit between the lines, by time", () => {
  const view: CorrectedView = {
    ...VIEW,
    markers: [
      { id: 1, kind: "key_moment", at_s: 4.5 },
      { id: 2, kind: "scene", at_s: 0 },
    ],
    timed_notes: [{ id: 1, at_s: 8, text: "Belle écoute" }],
  };
  const rows = buildModel(view).rows.map((r) => r.kind);
  // 0:00 line, 2–4 s untranscribed, the moment at 4.5 s, 5 s line, the note at 8 s, 9 s line.
  assert.deepEqual(rows, [
    "turn",
    "untranscribed",
    "moment",
    "turn",
    "note",
    "turn",
  ]);
});

test("the same voice going on is not named again; anything between names it again", () => {
  const turn = (index: number, speaker: string, start: number) => ({
    index,
    speaker,
    start,
    end: start + 1,
    edited: false,
    words: [word("mot", start)],
  });
  const view: CorrectedView = {
    ...VIEW,
    turns: [
      turn(0, "7", 0),
      turn(1, "7", 2),
      turn(2, "2", 4),
      turn(3, "2", 6),
      turn(4, "2", 30),
    ],
    untranscribed: [{ start: 20, end: 25 }],
  };
  const lines = buildModel(view).rows.filter(
    (r): r is TurnRow => r.kind === "turn",
  );
  assert.deepEqual(
    lines.map((r) => !!r.continued),
    [false, true, false, true, false], // the stretch not transcribed, between 3 and 4
  );
});

test("a chapter, a key moment or a note between two lines of a voice names it again", () => {
  const turn = (index: number, speaker: string | null, start: number) => ({
    index,
    speaker,
    start,
    end: start + 1,
    edited: false,
    words: [word("mot", start)],
  });
  const view: CorrectedView = {
    ...VIEW,
    turns: [
      turn(0, "7", 0),
      turn(1, "7", 2), // a chapter starts here
      turn(2, "7", 4),
      turn(3, "7", 10), // a note at 8 s before it
      turn(4, null, 12),
      turn(5, null, 14), // no voice: never « continued »
    ],
    untranscribed: [],
    phases: [{ ...CHAPTERED.phases[0], turn: 1, end_turn: 6 }],
    markers: [],
    timed_notes: [{ id: 1, at_s: 8, text: "une idée" }],
  };
  const lines = buildModel(view).rows.filter(
    (r): r is TurnRow => r.kind === "turn",
  );
  assert.deepEqual(
    lines.map((r) => !!r.continued),
    [false, false, true, false, false, false],
  );
});

test("naming a voice offers the people matching what is typed, then a guest or a free name", async () => {
  const { nameChoices } = await import("./transcript.ts");
  const person = (id: number, name: string, archived = false) =>
    ({
      id,
      space_id: 1,
      kind: "member",
      name,
      role: null,
      color_slot: id,
      archived,
    }) as const;
  const people = [
    person(1, "Elise"),
    person(2, "Nathalie"),
    person(3, "Lucie", true),
  ];
  const voice = (label: string | null, name: string) =>
    ({ label, name }) as unknown as Speaker;
  const me = voice("SPEAKER_01", "Nouvelle voix 1");
  const voices = [me, voice("SPEAKER_02", "Elise"), voice(null, "Sans voix")];
  const kinds = (c: { kind: string }[]) => c.map((x) => x.kind);

  assert.deepEqual(kinds(nameChoices("who", me, people, voices, "")), [
    "person",
    "person",
  ]); // archived left out
  // A part of a name: the people it matches first, and still a new name.
  assert.deepEqual(kinds(nameChoices("who", me, people, voices, "nath")), [
    "person",
    "guest",
    "free",
  ]);
  assert.deepEqual(kinds(nameChoices("who", me, people, voices, " elise ")), [
    "person",
  ]); // the exact name: no guest
  assert.deepEqual(nameChoices("who", me, people, voices, "  Lu  cie "), [
    { kind: "guest", name: "Lu cie" },
    { kind: "free", name: "Lu cie" },
  ]);
  // Who plays a character: everyone, whatever was typed on the first view.
  assert.equal(nameChoices("character", me, people, voices, "nath").length, 2);
  // The same as another voice: never itself, never a line without a voice.
  assert.deepEqual(kinds(nameChoices("same", me, people, voices, "")), [
    "voice",
  ]);
  // A line without a voice: nothing to name.
  assert.deepEqual(
    nameChoices("who", voice(null, "?"), people, voices, "Lucie"),
    [],
  );
});

test("the person whose voice it seems to be comes first, typed or not", async () => {
  const { nameChoices } = await import("./transcript.ts");
  const person = (id: number, name: string) =>
    ({
      id,
      space_id: 1,
      kind: "member",
      name,
      role: null,
      color_slot: id,
      archived: false,
    }) as const;
  const people = [person(1, "Elise"), person(2, "Elodie"), person(3, "Marie")];
  const me = {
    label: "S1",
    name: "Locuteur 1",
    proposal: { person_id: 2, name: "Elodie", color_slot: 2, distance: 0.1 },
  } as unknown as Speaker;
  const ids = (c: { kind: string; person?: { id: number } }[]) =>
    c.map((x) => x.person?.id);
  assert.deepEqual(ids(nameChoices("who", me, people, [me], "")), [2, 1, 3]);
  assert.deepEqual(ids(nameChoices("who", me, people, [me], "el")), [
    2,
    1,
    undefined,
    undefined,
  ]);
  // Who plays a character: no proposal there.
  assert.deepEqual(
    ids(nameChoices("character", me, people, [me], "")),
    [1, 2, 3],
  );
});

test("one voice shown: its lines, its chapters, the others folded into a count", async () => {
  const { focusModel, speakerMarks } =
    await import("./transcript.ts");
  const model = buildModel(CHAPTERED);
  const shape = (
    rows: { kind: string; count?: number; continued?: boolean }[],
  ) =>
    rows.map((r) =>
      r.kind === "others"
        ? `+${r.count}`
        : r.kind === "turn" && r.continued
          ? "turn…"
          : r.kind,
    );

  const marie = focusModel(model, "2");
  // Its chapter only (« Accueil » has none of its lines); the line of the other voice
  // before the chapter and the one after it, folded.
  assert.deepEqual(shape(marie.rows), ["+1", "phase", "turn", "+1"]);
  assert.deepEqual(
    marie.timed.map((r) => r.turn.index),
    [1],
  ); // the arrows stay within it

  const first = focusModel(model, "7");
  assert.deepEqual(shape(first.rows), ["phase", "turn", "phase", "+1", "turn"]); // its name said again after a fold

  assert.deepEqual(speakerMarks(model, "7"), [
    { start: 0, end: 0.9 },
    { start: 9, end: 9.3 },
  ]);
});

test("chapters being written run over the session, the last one cut where reading stopped", () => {
  const phase = {
    turn: 0,
    end_turn: 1,
    start: 0,
    end: null,
    kind: "scene",
    title: "",
    edited: false,
    marked: false,
  } as const;
  const spans = [
    { phase, number: 1, start: 30, end: 600 },
    { phase, number: 2, start: 600, end: 3600 },
  ];
  const laid = stripLayout(spans, 3600, true, 900);
  assert.equal(laid.spans[1].end, 900);
  assert.equal(laid.lead, 30);
  assert.equal(laid.unread, 2700);
  assert.deepEqual([laid.from, laid.to], [0, 3600]);
  const set = stripLayout(spans, 3600, false, 900);
  assert.deepEqual([set.from, set.to, set.lead, set.unread], [30, 3600, 0, 0]);
});

test("what the strip says while the chapters are written", () => {
  const p = {
    step: "reading",
    part: 2,
    parts: 7,
    read_until: 1,
    checked: 0,
    to_check: 0,
    problem: null,
  } as const;
  assert.equal(
    chaptersWriting(p),
    "Les chapitres s'écrivent · partie 3 sur 7 · vous pouvez déjà relire",
  );
  assert.equal(
    chaptersWriting({ ...p, step: "checking", checked: 4, to_check: 5 }),
    "Les chapitres se vérifient · 5 sur 5",
  );
  assert.equal(
    chaptersWriting({ ...p, step: "checking", to_check: 0 }),
    "Les chapitres se vérifient",
  );
  assert.equal(
    chaptersWriting(null),
    "Les chapitres s'écrivent · vous pouvez déjà relire",
  );
  assert.equal(changesChapters({ kind: "set_phase" }), true);
  assert.equal(changesChapters({ kind: "edit_text" }), false);
});

test("the guided naming: voices in the order heard, the recognised person, then those present", () => {
  const people = [
    {
      id: 1,
      space_id: 1,
      kind: "member",
      name: "Ana",
      role: null,
      color_slot: 1,
      archived: false,
    },
    {
      id: 2,
      space_id: 1,
      kind: "member",
      name: "Bob",
      role: null,
      color_slot: 2,
      archived: false,
    },
    {
      id: 3,
      space_id: 1,
      kind: "member",
      name: "Cléo",
      role: null,
      color_slot: 3,
      archived: false,
    },
  ] as Person[];
  const v1 = speaker("1", "Voix 1", {
    proposal: { person_id: 3, name: "Cléo", color_slot: 3, distance: 0.1 },
  });
  const v2 = speaker("2", "Voix 2");
  const ana = speaker("3", "Ana", { named: true, person_id: 1 });
  const order = whoOrder(v1, people, [v1, v2, ana], [1, 2]);
  assert.deepEqual(
    order.map((p) => p.name),
    ["Cléo", "Bob", "Ana"],
  );
  assert.equal(hasVoice(people[0], v1, [v1, v2, ana]), true);
  assert.equal(hasVoice(people[0], ana, [v1, v2, ana]), false);
  assert.deepEqual(askFor(v1, people, [v1, v2, ana]), { person: people[2], merge: false });
  const anaAgain = speaker("4", "Voix 4", {
    proposal: { person_id: 1, name: "Ana", color_slot: 1, distance: 0.1 },
  });
  assert.deepEqual(askFor(anaAgain, people, [v1, ana, anaAgain]), {
    person: people[0],
    merge: true,
  });
  assert.deepEqual(
    recognised([v1, v2, ana, anaAgain], people).map((r) => [r.voice.label, r.person.name, r.merge]),
    [
      ["1", "Cléo", false],
      ["4", "Ana", true],
    ],
  );
});

test("one « Oui » names together neither a merge nor a second voice of a person", () => {
  const cleo = { id: 3, name: "Cléo" } as Person;
  const ana = { id: 1, name: "Ana" } as Person;
  const r = (label: string, person: Person, merge = false) => ({ label, person, merge });
  assert.deepEqual(
    askedTogether([r("1", cleo), r("2", ana, true), r("3", cleo), r("4", ana)]).map((x) => x.label),
    ["1", "4"],
  );
});

test("recognising voices is offered after a naming, once, in a space that does not", () => {
  const off = { voice_recognition: false, voice_recognition_offered: false };
  const marie = speaker("1", "Marie", { named: true, person_id: 1 });
  const hamlet = speaker("2", "Hamlet", { named: true, person_id: 1, character: "Hamlet" });
  assert.equal(offerDue(off, true, false, [marie]), true);
  assert.equal(offerDue(off, false, false, [marie]), false);
  assert.equal(offerDue(off, true, true, [marie]), false);
  assert.equal(offerDue({ ...off, voice_recognition: true }, true, false, [marie]), false);
  assert.equal(offerDue({ ...off, voice_recognition_offered: true }, true, false, [marie]), false);
  assert.equal(offerDue(off, true, false, [hamlet]), false);
  assert.equal(offerDue(undefined, true, false, [marie]), false);
});

test("the header asks of the voices recognised by their names, each once", () => {
  assert.equal(whoAsk(["Marie"]), "Marie ?");
  assert.equal(whoAsk(["Marie", "Paul"]), "Marie et Paul ?");
  assert.equal(whoAsk(["Marie", "Paul", "Marie", "Léa"]), "Marie, Paul et Léa ?");
});

test("voices to name come the most talkative first, with their own lines", () => {
  const line = (index: number, who: string) => ({
    index,
    speaker: who,
    start: index * 10,
    end: index * 10 + 2,
    edited: false,
    words: [word("mot", index * 10)],
  });
  const model = buildModel({
    ...VIEW,
    turns: [line(0, "2"), line(1, "1"), line(2, "2"), line(3, "3")],
    speakers: [
      speaker("1", "Voix 1", { seconds: 30 }),
      speaker("2", "Voix 2", { seconds: 4 }),
      speaker("3", "Marie", { named: true }),
    ],
    phases: [],
  });
  assert.deepEqual(
    voicesToName(model).map((s) => s.label),
    ["1", "2"],
  );
  assert.deepEqual(
    voiceTurns(model, "2").map((r) => r.turn.index),
    [0, 2],
  );
});

test("a voice's lines for naming: the longest first, an unmeasured one last", () => {
  const row = (index: number, start: number | null, end: number | null) =>
    ({
      kind: "turn",
      key: `t${index}`,
      turn: { index, speaker: "1", start, end, edited: false, words: [] },
      speaker: speaker("1", "Voix 1"),
    }) as TurnRow;
  const lines = [
    row(0, 0, 2),
    row(1, 10, 18),
    row(2, null, 30),
    row(3, 40, 43),
  ];
  assert.deepEqual(
    namingLines(lines, "long").map((r) => r.turn.index),
    [1, 3, 0, 2],
  );
  assert.deepEqual(
    namingLines(lines, "time").map((r) => r.turn.index),
    [0, 1, 2, 3],
  );
  assert.equal(turnSeconds(lines[2].turn), null);
});

test("on the strip: the nearest measured line", () => {
  const row = (index: number, start: number | null, end: number | null) =>
    ({
      kind: "turn",
      key: `t${index}`,
      turn: { index, speaker: "1", start, end, edited: false, words: [] },
      speaker: speaker("1", "Voix 1"),
    }) as TurnRow;
  const lines = [row(0, 10, 12), row(1, null, null), row(2, 100, 130)];
  assert.equal(nearestLine(lines, 70)?.turn.index, 2);
  assert.equal(nearestLine(lines, 0)?.turn.index, 0);
  assert.equal(nearestLine([row(1, null, null)], 5), null);
});

test("a measured peak as a bar's height", () => {
  assert.equal(waveHeight(0), 1);
  assert.equal(waveHeight(-30), 0.5);
  assert.equal(waveHeight(-120), 0);
  assert.equal(waveHeight(3), 1);
});

test("redoByLine keeps every correction to take back, several on one line", () => {
  const item = (edit_id: number, turn: number | null) => ({
    edit_id, description: "", reason: "", at_s: null, text: "t", partial: false, turn, speaker: null,
  });
  const lines = redoByLine([item(1, 4), item(2, null), item(3, 4), item(4, 7)]);
  assert.deepEqual([...lines.keys()], [4, 7]);
  assert.deepEqual(lines.get(4)!.map((c) => c.edit_id), [1, 3]);
});

test("a line put back and the place of one to put back sit between the lines, by time", () => {
  const view: CorrectedView = {
    ...VIEW,
    restored: [
      { edit_id: 7, after: 1, start: 6, end: 7, speaker: null, text: "Remise" },
      // At the very time of the next line: still after the line the service says.
      { edit_id: 6, after: 0, start: 5, end: 5.5, speaker: null, text: "Avant" },
    ],
    carryover: {
      from_run_id: "r0",
      carried: 0,
      not_carried: [
        // No line covers it: asked at its place.
        { edit_id: 8, description: "", reason: "", at_s: 8.5, text: "T", partial: false, turn: null, speaker: null },
        // A voice: no place, listed in « Versions ».
        { edit_id: 9, description: "", reason: "", at_s: 1, text: null, partial: false, turn: null, speaker: null },
      ],
    },
  };
  const rows = buildModel(view).rows;
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["turn", "restored", "untranscribed", "turn", "restored", "place", "turn"],
  );
  const restored = rows[4];
  assert.ok(restored.kind === "restored" && restored.speaker.name === "Locuteur inconnu");
  const after = rows[6];
  assert.ok(after.kind === "turn" && !after.continued);
});

test("taken back at its passage on a line or at a place; a voice, or a text with no time, stays listed", () => {
  const item = (turn: number | null, text: string | null, at_s: number | null) => ({
    edit_id: 1, description: "", reason: "", at_s, text, partial: false, turn, speaker: null,
  });
  assert.equal(atPassage(item(3, "t", 4)), true);
  assert.equal(atPassage(item(null, "t", 4)), true);
  assert.equal(atPassage(item(null, null, 4)), false);
  assert.equal(atPassage(item(null, "t", null)), false);
});

test("the voice of a line to put back: none when the service says none, unknown if not in the view", () => {
  const speakerOf = buildModel(VIEW).speakerOf;
  const item = (speaker: string | null) => ({
    edit_id: 1, description: "", reason: "", at_s: 3, text: "t", partial: false, turn: null, speaker,
  });
  assert.equal(putBackVoice(speakerOf, item(null)), null);
  const known = VIEW.speakers[0];
  assert.equal(putBackVoice(speakerOf, item(known.label))?.name, known.name);
  assert.equal(putBackVoice(speakerOf, item("SPEAKER_99"))?.name, "Locuteur inconnu");
});

test("a batch of corrections is listed and named once", () => {
  const edit = (id: number, batch: string | null) => ({
    id, kind: "edit_text", description: `Texte corrigé ${id}`, created_at: "", reverted: false,
    undone_by: null, redone: false, turn: id, already: false, batch,
  });
  const edits = [edit(1, null), edit(2, "b"), edit(3, "b"), edit(4, "b")];
  assert.deepEqual(listedEdits(edits).map((e) => e.id), [4, 1]);
  assert.equal(editLabel(edits[3], edits), "Texte corrigé sur 3 répliques");
  assert.equal(editLabel(edits[0], edits), "Texte corrigé 1");
  // Its latest line reset alone: the batch stays listed by a line still in force.
  const halfUndone = [edits[0], edits[1], edits[2], { ...edits[3], reverted: true }];
  const shown = listedEdits(halfUndone)[0];
  assert.equal(shown.id, 3);
  assert.equal(editLabel(shown, halfUndone), "Texte corrigé sur 2 répliques");
  // The voices recognised named by one « Oui » (ADR 0103): a batch of voices.
  const voices = [
    { ...edits[0], id: 5, kind: "assign_speaker", batch: "b2", description: "Voix 1 → Marie" },
    { ...edits[0], id: 6, kind: "merge_speakers", batch: "b2", description: "Voix 2 réunie à Paul" },
  ];
  assert.equal(editLabel(voices[1], voices), "2 voix nommées");
});

test("the time of the line heard pauses, then goes on; another plays from its start", async () => {
  const { timeButton } = await import("./transcript.ts");
  assert.deepEqual(timeButton(65, true, true), { label: "Mettre en pause", toggles: true });
  assert.deepEqual(timeButton(65, true, false), { label: "Reprendre la lecture", toggles: true });
  assert.deepEqual(timeButton(65, false, true), {
    label: "Lire à partir de 1:05",
    toggles: false,
  });
});

test("a click on a word plays from its measured start, never from a word without one", async () => {
  const { playFrom } = await import("./transcript.ts");
  const words = [{ start: 1.2 }, { start: null }, { start: 0 }];
  assert.equal(playFrom(words, 0), 1.2);
  assert.equal(playFrom(words, 1), null);
  assert.equal(playFrom(words, 2), 0);
  assert.equal(playFrom(words, 5), null);
  assert.equal(playFrom(words, null), null);
});

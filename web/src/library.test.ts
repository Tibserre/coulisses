import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, Session, Space } from "./api.ts";
import {
  moveBack,
  movedText,
  buildTree,
  columnSpace,
  connectorChanges,
  connectorChoice,
  nameMatches,
  noteSpace,
  parseRoute,
  sessionHref,
  sessionName,
  sessionsUnderWay,
  underWay,
  unreadVoices,
} from "./library.ts";

const NOW = new Date("2026-10-07T12:00:00Z");

test("a search hit opens its session at the measured time", () => {
  assert.deepEqual(parseRoute("#/seance/abc?t=12.5"), { page: "session", id: "abc", at: 12.5, tab: null });
  assert.deepEqual(parseRoute("#/seance/abc?onglet=resume"), { page: "session", id: "abc", at: null, tab: "summary" });
  assert.deepEqual(parseRoute("#/seance/abc?t=nope"), { page: "session", id: "abc", at: null, tab: null });
  assert.equal(sessionHref("abc", 12.53), "#/seance/abc?t=12.5");
  assert.equal(sessionHref("abc", null, "summary"), "#/seance/abc?onglet=resume");
  assert.deepEqual(parseRoute("#/espaces/3"), { page: "space", id: 3, part: null });
  assert.deepEqual(parseRoute("#/espaces/3/glossaire"), { page: "space", id: 3, part: "glossaire" });
  assert.deepEqual(parseRoute("#/espaces/3/autre"), { page: "space", id: 3, part: null });
  assert.deepEqual(parseRoute("#/reglages"), { page: "settings", part: null });
  assert.deepEqual(parseRoute(""), { page: "home" });
});

test("a session without a title is named by its day", () => {
  const name = sessionName({ title: null, recorded_at: "2026-10-06T19:05:00Z" }, NOW);
  assert.match(name, /^Séance du 6 octobre, \d+ h 05$/); // the hour in the Mac's own time zone
  assert.equal(sessionName({ title: "Filage", recorded_at: "2026-10-06T19:00:00Z" }, NOW), "Filage");
});

test("the side column marks what is going on", () => {
  assert.equal(underWay({ id: "s1", job_state: null }, "s1"), "recording");
  assert.equal(underWay({ id: "s1", job_state: "running" }, null), "processing");
  assert.equal(
    underWay({ id: "s1", job_state: "failed", processing_stopped: true }, null),
    null,
  );
  assert.equal(underWay({ id: "s1", job_state: "failed" }, null), "failed");
  assert.equal(underWay({ id: "s1", job_state: "done" }, null), null);
});

const space = (id: number, archived = false): Space =>
  ({ id, name: `Espace ${id}`, voice_recognition: false, archived }) as Space;
const project = (id: number, space_id: number, name: string, archived = false): Project => ({
  id,
  space_id,
  name,
  archived,
});
const session = (id: string, space_id: number, project_id: number | null, day: string): Session =>
  ({ id, space_id, project_id, recorded_at: `2026-10-${day}T10:00:00Z`, title: null }) as Session;

test("the tree groups sessions by space and project, the most recent first", () => {
  const tree = buildTree(
    [space(1), space(2, true)],
    [project(10, 1, "Spectacle"), project(11, 1, "ateliers"), project(12, 1, "Ancien", true)],
    [
      session("a", 1, 10, "01"),
      session("b", 1, 10, "05"),
      session("c", 1, null, "03"),
      session("d", 1, 12, "02"),
      session("e", 2, null, "04"),
    ],
  );
  assert.equal(tree.length, 2); // an archived space keeps its sessions listed (apart)
  assert.deepEqual(tree[1].loose.map((s) => s.id), ["e"]);
  const [troupe] = tree;
  assert.deepEqual(troupe.projects.map((p) => p.project.name), ["ateliers", "Spectacle"]);
  assert.deepEqual(troupe.projects[1].sessions.map((s) => s.id), ["b", "a"]);
  assert.deepEqual(troupe.loose.map((s) => s.id), ["c"]);
  assert.deepEqual(troupe.archived[0].sessions.map((s) => s.id), ["d"]);
});

test("a group shows its latest sessions, and keeps in sight those that must be", async () => {
  const { visibleSessions } = await import("./library.ts");
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  assert.deepEqual(visibleSessions(ids, 5, () => false), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(visibleSessions(ids, 5, (s) => s === "g"), ["a", "b", "c", "d", "e", "g"]);
});

test("the settings open on the tab the address asks for", () => {
  assert.deepEqual(parseRoute("#/reglages?onglet=transcription"), { page: "settings", part: "transcription" });
  assert.deepEqual(parseRoute("#/reglages"), { page: "settings", part: null });
});

test("the home page records where it was chosen, else where the latest session was", async () => {
  const { startSpace } = await import("./library.ts");
  const spaces = [
    { id: 1, archived: false },
    { id: 2, archived: false },
    { id: 3, archived: true },
  ];
  const latest = [{ space_id: 2 }, { space_id: 1 }];
  assert.equal(startSpace(spaces, latest, 1), 1);
  assert.equal(startSpace(spaces, latest, null), 2);
  assert.equal(startSpace(spaces, latest, 3), 2); // archived since: no session starts there
  assert.equal(startSpace(spaces, [], 9), 1);
  assert.equal(startSpace([], [], null), null);
});

test("an import takes one audio or video file, and says why it refuses", async () => {
  const { droppedFile } = await import("./library.ts");
  const file = (name: string, type = "") => ({ name, type });
  assert.deepEqual(droppedFile([file("repetition.MP4")]), { file: file("repetition.MP4") });
  assert.deepEqual(droppedFile([file("note", "audio/x-m4a")]), { file: file("note", "audio/x-m4a") });
  assert.match(
    (droppedFile([file("a.m4a"), file("b.m4a")]) as { refusal: string }).refusal,
    /2 fichiers déposés/,
  );
  assert.match(
    (droppedFile([file("programme.pdf", "application/pdf")]) as { refusal: string }).refusal,
    /ni un fichier audio ni une vidéo/,
  );
  assert.ok("refusal" in droppedFile([]));
});

test("an import goes where it was asked, unless that space is archived", async () => {
  const { importPlace } = await import("./library.ts");
  const spaces = [
    { id: 1, archived: false },
    { id: 2, archived: true },
    { id: 3, archived: false },
  ];
  const latest = [{ space_id: 3 }];
  assert.deepEqual(importPlace({ spaceId: 1, projectId: 7 }, spaces, latest, null), {
    spaceId: 1,
    projectId: 7,
  });
  assert.deepEqual(importPlace({ spaceId: 2, projectId: 7 }, spaces, latest, null), {
    spaceId: 3,
    projectId: null,
  });
  assert.deepEqual(importPlace({ spaceId: null, projectId: null }, spaces, latest, 1), {
    spaceId: 1,
    projectId: null,
  });
});

test("the column follows what is open, else shows the space it showed last", () => {
  const spaces = [{ id: 1, archived: false }, { id: 2, archived: true }, { id: 3, archived: false }];
  assert.equal(columnSpace(spaces, [{ space_id: 3 }], 2, 1), 2);
  assert.equal(columnSpace(spaces, [{ space_id: 3 }], null, 1), 1);
  assert.equal(columnSpace(spaces, [{ space_id: 3 }], null, 9), 3);
  assert.equal(columnSpace([], [], null, null), null);
});

test("« Nouvelle note » records in the space shown, unless it is archived", () => {
  const spaces = [{ id: 1, archived: false }, { id: 2, archived: true }, { id: 3, archived: false }];
  assert.equal(noteSpace(spaces, [{ space_id: 1 }], 3, null), 3);
  assert.equal(noteSpace(spaces, [{ space_id: 1 }], 2, null), 1);
  assert.equal(noteSpace(spaces, [{ space_id: 1 }], 2, 3), 3);
});

test("the connector's three answers stand for its two settings, closing keeps the names one", () => {
  assert.equal(connectorChoice({ connector_access: false, connector_names: true }), "closed");
  assert.equal(connectorChoice({ connector_access: true, connector_names: false }), "anonymous");
  assert.equal(connectorChoice({ connector_access: true, connector_names: true }), "named");
  assert.deepEqual(connectorChanges("closed"), { connector_access: false });
  assert.deepEqual(connectorChanges("anonymous"), { connector_access: true, connector_names: false });
  assert.deepEqual(connectorChanges("named"), { connector_access: true, connector_names: true });
});

test("a name is found without minding case or accents", () => {
  assert.ok(nameMatches("Léa", "lea"));
  assert.ok(nameMatches("Maëlle", "MAEL"));
  assert.ok(!nameMatches("Paul", "lea"));
});

test("a move is undone per project left, without the sessions already there", () => {
  const at = (id: string, project_id: number | null) => ({ id, project_id }) as Session;
  const all = [at("a", 1), at("b", null), at("c", 1), at("d", 2)];
  assert.deepEqual(moveBack(all, ["a", "b", "c", "d"], 2), [
    [1, ["a", "c"]],
    [null, ["b"]],
  ]);
  assert.deepEqual(moveBack(all, ["d"], 2), []);
  assert.equal(movedText(1, null), "Séance rangée dans «\u00a0Sans projet\u00a0»");
  assert.equal(movedText(2, "Tournée"), "2 séances rangées dans «\u00a0Tournée\u00a0»");
});

test("the voices that could not be read are said with their sessions, once each", () => {
  assert.equal(unreadVoices([]), null);
  assert.match(unreadVoices(["« Lundi »", "« Lundi »", "la séance du 03/12/2026"])!, /les voix de « Lundi », la séance du 03\/12\/2026 pour/);
});

test("« En cours »: recording, processed, waiting, failed, the latest first in each", () => {
  const at = (id: string, day: string, job_state: string | null, more = {}) =>
    ({ ...session(id, 1, null, day), job_state, ...more }) as Session;
  const rows = sessionsUnderWay(
    [
      at("failed", "07", "failed"),
      at("done", "06", "done"),
      at("stopped", "06", "failed", { processing_stopped: true }),
      at("old", "01", "running"),
      at("new", "02", "running"),
      at("queued", "05", "queued"),
      at("rec", "03", null),
    ],
    "rec",
  );
  assert.deepEqual(
    rows.map((r) => [r.session.id, r.kind]),
    [["rec", "recording"], ["new", "processing"], ["old", "processing"], ["queued", "waiting"], ["failed", "failed"]],
  );
});

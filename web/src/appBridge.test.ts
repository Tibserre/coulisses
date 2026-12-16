// Run with `npm test` (Node's own test runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import { appNotifications, appUpdates } from "./appBridge.ts";

const sent: unknown[] = [];
const app = (updates: object | undefined) => ({
  coulissesApp: updates === undefined ? undefined : { updates },
  webkit: {
    messageHandlers: {
      coulisses: { postMessage: (m: unknown) => sent.push(m) },
    },
  },
});

test("no updates where the app gives none (development app, browser)", () => {
  assert.equal(appUpdates({}), null);
  assert.equal(appUpdates(app(undefined)), null);
  assert.equal(
    appUpdates({ coulissesApp: { updates: { automatic: true } } }),
    null,
  );
});

test("the published app's state is read, never guessed", () => {
  const updates = appUpdates(
    app({ automatic: true, lastCheck: "2026-10-13T08:00:00Z" }),
  );
  assert.deepEqual(updates?.state, {
    automatic: true,
    lastCheck: "2026-10-13T08:00:00Z",
    ready: false,
    version: null,
    sparkleFirst: false,
  });
  assert.equal(appUpdates(app({ automatic: true, lastCheck: null, ready: true }))?.state.ready, true);
  assert.equal(appUpdates(app({ sparkleFirst: true }))?.state.sparkleFirst, true);
  // Anything else than a plain yes is a no: the checks stay off.
  assert.deepEqual(appUpdates(app({ automatic: "oui", lastCheck: 3, ready: "oui", sparkleFirst: "oui" }))?.state, {
    automatic: false,
    lastCheck: null,
    ready: false,
    version: null,
    sparkleFirst: false,
  });
  assert.equal(appUpdates(app({ automatic: true, lastCheck: null, version: "0.46.0" }))?.state.version, "0.46.0");
});

test("the card shows once per version, never when none waits", async () => {
  const { cardDue } = await import("./appBridge.ts");
  assert.equal(cardDue(true, "0.46.0", null), true);
  assert.equal(cardDue(true, "0.46.0", "0.46.0"), false);
  assert.equal(cardDue(true, "0.47.0", "0.46.0"), true);
  assert.equal(cardDue(false, "0.46.0", null), false);
  assert.equal(cardDue(true, null, "?"), false);
});

test("the page asks the app; it decides nothing itself", () => {
  sent.length = 0;
  const updates = appUpdates(app({ automatic: false, lastCheck: null }));
  updates?.setAutomatic(true);
  updates?.checkNow();
  updates?.announceReminder(true);
  updates?.announceReminder(false);
  assert.deepEqual(sent, [
    { action: "mises-a-jour-automatiques", value: true },
    { action: "rechercher-mises-a-jour" },
    { action: "rappel-mises-a-jour", value: true },
    { action: "rappel-mises-a-jour", value: false },
  ]);
});

test("whether macOS lets the app notify is read, never guessed", () => {
  assert.equal(appNotifications({}), null);
  assert.equal(appNotifications({ coulissesApp: { notifications: "allowed" } }), "allowed");
  assert.equal(appNotifications({ coulissesApp: { notifications: "denied" } }), "denied");
  assert.equal(appNotifications({ coulissesApp: { notifications: "unknown" } }), "unknown");
  assert.equal(appNotifications({ coulissesApp: { notifications: "peut-être" } }), null);
});

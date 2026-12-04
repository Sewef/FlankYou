import { test } from "node:test";
import assert from "node:assert/strict";
import { watchScene } from "../src/scene-controller.js";
import { deferred, image, mockObr, settle } from "./helpers.js";

test("player/scene lifecycle starts and stops observation and releases subscriptions", async () => {
  const { obr, state, callbacks } = mockObr();
  const updates = [];
  const statuses = [];
  state.role = "PLAYER";
  const scene = watchScene(obr, { onChange: (value) => updates.push(value), onStatus: (value) => statuses.push(value) });
  await scene.start();
  assert.equal(state.reads, 0);
  assert.equal(callbacks.items, undefined);
  callbacks.player({ role: "GM" });
  await settle();
  assert.equal(updates.length, 1);
  callbacks.ready(false);
  assert.equal(callbacks.items, undefined);
  await scene.refresh();
  assert.equal(updates.length, 1);
  callbacks.ready(true);
  await settle();
  assert.equal(updates.length, 2);
  callbacks.player({ role: "PLAYER" });
  assert.deepEqual(statuses.at(-1), { isGm: false, ready: true });
  scene.stop();
  assert.deepEqual(callbacks, {});
});

test("computed metadata and unchanged grid events do not recalculate tokens", async () => {
  const { obr, state, callbacks, key } = mockObr();
  const scene = watchScene(obr, { onChange: () => {} });
  await scene.start();
  state.items[0].metadata[key] = { isFlanked: true };
  callbacks.items(state.items);
  callbacks.grid({ dpi: 150, type: "SQUARE", color: "red" });
  await settle();
  assert.equal(state.reads, 1);
  state.items[0].position.x = 150;
  callbacks.items(state.items);
  await settle();
  assert.equal(state.reads, 2);
  scene.stop();
});

test("settings are normalized, notify the panel, and recalculate only when changed", async () => {
  const { obr, state, callbacks, key } = mockObr([image("mount", { layer: "MOUNT" })]);
  const updates = [];
  const scene = watchScene(obr, { onChange: (value) => updates.push(value) });
  await scene.start();
  assert.equal(updates[0].tokens.length, 0);
  callbacks.settings({ [key]: { ruleset: "dnd", mountsCanFlank: true } });
  await settle();
  assert.equal(updates.at(-1).tokens.length, 1);
  assert.equal(updates.at(-1).settings.ruleset, "dnd");
  const reads = state.reads;
  callbacks.settings({ [key]: { ruleset: "dnd", mountsCanFlank: true, unrelated: 5 } });
  await settle();
  assert.equal(state.reads, reads);
  scene.stop();
});

test("refresh calls coalesce and changes during calculation run once more without publishing stale data", async () => {
  const { obr, state, callbacks } = mockObr();
  const entered = deferred();
  const gate = deferred();
  const updates = [];
  let calculating = 0;
  let maxCalculating = 0;
  obr.scene.grid.snapPosition = async (position) => {
    calculating += 1;
    maxCalculating = Math.max(maxCalculating, calculating);
    entered.resolve();
    await gate.promise;
    calculating -= 1;
    return position;
  };
  const scene = watchScene(obr, { onChange: (value) => updates.push(value) });
  const started = scene.start();
  await entered.promise;
  state.items[0].position.x = 300;
  callbacks.items(state.items);
  const refreshes = [scene.refresh(), scene.refresh(), scene.refresh()];
  gate.resolve();
  await Promise.all([started, ...refreshes]);
  assert.equal(state.reads, 2);
  assert.equal(maxCalculating, 1);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].tokens[0].position.x, 300);
  scene.stop();
});

test("switching scene while snapping discards the old result", async () => {
  const { obr, state, callbacks } = mockObr();
  const entered = deferred();
  const gate = deferred();
  const updates = [];
  obr.scene.grid.snapPosition = async (position) => { entered.resolve(); await gate.promise; return position; };
  const scene = watchScene(obr, { onChange: (value) => updates.push(value) });
  const started = scene.start();
  await entered.promise;
  callbacks.ready(false);
  state.items = [image("new-scene")];
  callbacks.ready(true);
  gate.resolve();
  await started;
  assert.deepEqual(updates.map((value) => value.tokens[0].id), ["new-scene"]);
  scene.stop();
});

test("rate limiting retries once after a delay and stopping cancels retries", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { obr, state } = mockObr();
  const getItems = obr.scene.items.getItems;
  let attempts = 0;
  obr.scene.items.getItems = async () => {
    attempts += 1;
    if (attempts === 1) throw { error: { name: "RateLimitHit" } };
    return getItems();
  };
  const scene = watchScene(obr, { onChange: () => {} });
  await scene.start();
  assert.equal(attempts, 1);
  t.mock.timers.tick(500);
  await settle();
  assert.equal(attempts, 2);
  assert.equal(state.reads, 1);
  obr.scene.items.getItems = async () => { attempts += 1; throw { name: "RateLimitHit" }; };
  await scene.refresh();
  scene.stop();
  t.mock.timers.tick(500);
  await settle();
  assert.equal(attempts, 3);
});

test("artifact repair requests refresh even with unchanged token inputs", async () => {
  const { obr, state, callbacks } = mockObr();
  let broken = false;
  let resets = 0;
  const scene = watchScene(obr, {
    onChange: () => {}, needsRefresh: () => broken, onReset: () => { resets += 1; },
  });
  await scene.start();
  broken = true;
  callbacks.items(state.items);
  await settle();
  assert.equal(state.reads, 2);
  await scene.refresh(true);
  assert.equal(resets, 2);
  scene.stop();
});

test("permission changes automatically refresh the panel and background inputs", async () => {
  const { obr, state, key } = mockObr();
  const updates = [];
  const scene = watchScene(obr, { onChange: (value) => updates.push(value) });
  await scene.start();
  await obr.scene.items.updateItems(["token"], (items) => { items[0].metadata[key] = { canFlank: false }; });
  await settle();
  assert.equal(updates.length, 2);
  assert.equal(updates.at(-1).tokens[0].canFlank, false);
  await obr.scene.items.updateItems(["token"], (items) => { delete items[0].metadata[key].canFlank; });
  await settle();
  assert.equal(updates.length, 3);
  assert.equal(updates.at(-1).tokens[0].canFlank, true);
  assert.equal(state.reads, 3);
  scene.stop();
});

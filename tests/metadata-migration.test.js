import { test } from "node:test";
import assert from "node:assert/strict";
import { hasLegacyCombatMetadata, migrateCombatMetadata, updateTokenMetadata } from "../src/items.js";
import { watchScene } from "../src/scene-controller.js";
import { image, mockObr, settle } from "./helpers.js";

test("migration covers hidden tokens, excluded mounts and false legacy flags; clean items are not rewritten", async () => {
  const { obr, state, key } = mockObr();
  state.items = [
    image("hidden", { visible: false, metadata: { [key]: { immune: true } } }),
    image("mount", { layer: "MOUNT", metadata: { [key]: { inactive: true } } }),
    image("false-flags", { metadata: { [key]: { immune: false, inactive: false } } }),
    image("clean", { metadata: { foreign: { immune: true }, [key]: { canFlank: false, canBeFlanked: true } } }),
    image("untouched"),
  ];
  const untouched = structuredClone(state.items.slice(3));
  const writes = [];
  const updateItems = obr.scene.items.updateItems;
  obr.scene.items.updateItems = async (ids, update) => { writes.push(ids); await updateItems(ids, update); };
  assert.equal(await migrateCombatMetadata(obr, state.items), true);
  assert.deepEqual(writes, [["hidden", "mount", "false-flags"]]);
  assert.deepEqual(state.items.slice(0, 3).map((item) => item.metadata[key]), [
    { canFlank: true, canBeFlanked: false },
    { canFlank: false, canBeFlanked: false },
    { canFlank: true, canBeFlanked: true },
  ]);
  assert.deepEqual(state.items.slice(3), untouched);
  assert.equal(state.items.some(hasLegacyCombatMetadata), false);
  assert.equal(await migrateCombatMetadata(obr, state.items), false);
  assert.equal(writes.length, 1);
});

test("any token edit also removes legacy fields and keeps permissions", async () => {
  const { obr, state, key } = mockObr([image("token")]);
  state.items[0].metadata[key] = { inactive: true, immune: false };
  await updateTokenMetadata(obr, ["token"], { team: "team3" });
  assert.deepEqual(state.items[0].metadata[key], { team: "team3", canFlank: false, canBeFlanked: false });
});

test("background observation migrates on scene load and when legacy tokens are imported", async () => {
  const { obr, state, key, callbacks } = mockObr();
  state.items[0].metadata[key] = { immune: true };
  const snapshots = [];
  const scene = watchScene(obr, {
    needsRefresh: (items) => items.some(hasLegacyCombatMetadata),
    onChange: async (snapshot) => {
      if (await migrateCombatMetadata(obr, snapshot.items)) { scene.refresh(); return; }
      snapshots.push(snapshot);
    },
  });
  await scene.start();
  assert.deepEqual(state.items[0].metadata[key], { canFlank: true, canBeFlanked: false });
  assert.equal(snapshots.at(-1).tokens[0].canBeFlanked, false);
  // Neither visibility nor a false legacy flag affects the combat signature.
  // The explicit legacy check must still trigger cleanup on import.
  state.items.push(image("imported", { visible: false, metadata: { [key]: { inactive: false } } }));
  callbacks.items(state.items);
  await settle();
  assert.deepEqual(state.items[1].metadata[key], { canFlank: true, canBeFlanked: true });
  assert.equal(state.items.some(hasLegacyCombatMetadata), false);
  const reads = state.reads;
  callbacks.items(state.items);
  await settle();
  assert.equal(state.reads, reads);
  scene.stop();
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { getTokenGridOrigin, getTokenSizeInCells, toTokenCellInfo, worldToCell } from "../src/grid.js";
import { getTokenState, getTokenInputSignature } from "../src/scene-state.js";
import { getFlankedMetadataChanges, updateTokenMetadata } from "../src/items.js";
import { readSettings, saveSettings } from "../src/settings.js";
import { image, mockObr } from "./helpers.js";

test("settings normalize missing/invalid data and preserve unrelated metadata on save", async () => {
  const { obr, state, key } = mockObr();
  assert.deepEqual(readSettings({ [key]: { ruleset: "bad", mountsCanFlank: "true" } }), {
    ruleset: "ptu", mountsCanFlank: false, showHitboxes: false,
  });
  state.metadata = { other: { keep: true }, [key]: { custom: 1, ruleset: "dnd" } };
  await saveSettings(obr, { showHitboxes: true });
  assert.deepEqual(state.metadata, {
    other: { keep: true }, [key]: { custom: 1, ruleset: "dnd", showHitboxes: true },
  });
});

test("token edits preserve foreign data, remove immunity, and respect layer/visibility filters", async () => {
  const { obr, state, key } = mockObr();
  state.items = [
    image("character", { metadata: { foreign: 42, [key]: { immune: true, isFlanked: false } } }),
    image("mount", { layer: "MOUNT" }), image("hidden", { visible: false }), image("map", { layer: "MAP" }),
  ];
  await updateTokenMetadata(obr, state.items.map((item) => item.id), { team: "team2", immune: undefined }, false);
  assert.deepEqual(state.items[0].metadata, { foreign: 42, [key]: { team: "team2", isFlanked: false } });
  assert.deepEqual(state.items.slice(1).map((item) => item.metadata), [{}, {}, {}]);
  await updateTokenMetadata(obr, ["mount"], { team: "team1" });
  assert.equal(state.items[1].metadata[key].team, "team1");
});

test("flanked metadata updates only differences and clears mounts excluded by the current rules", () => {
  const { key } = mockObr();
  const items = [image("a"), image("b", { metadata: { [key]: { isFlanked: true } } }),
    image("mount", { layer: "MOUNT", metadata: { [key]: { isFlanked: true } } })];
  assert.deepEqual(getFlankedMetadataChanges(items, [{ id: "a", flanked: false }, { id: "b", flanked: true }]), ["a", "mount"]);
  assert.deepEqual(getFlankedMetadataChanges(items, [{ id: "a", flanked: true }, { id: "b", flanked: false }]), ["a", "b", "mount"]);
});

test("input signatures ignore computed metadata and item order, and track actual rule inputs", () => {
  const { key } = mockObr();
  const items = [image("a"), image("b")];
  const before = getTokenInputSignature(items, false);
  items[0].metadata = { [key]: { isFlanked: true, hitbox: true } };
  assert.equal(getTokenInputSignature(items.toReversed(), false), before);
  items[0].metadata[key].immune = true;
  assert.notEqual(getTokenInputSignature(items, false), before);
});

test("grid geometry handles DPI, scale, offsets, mirrored images, and rotation", () => {
  const item = image("a", { image: { width: 400, height: 200 }, grid: { dpi: 100, offset: { x: 100, y: 50 } },
    scale: { x: -1, y: 2 }, rotation: 90, position: { x: 10, y: 20 } });
  assert.deepEqual(getTokenSizeInCells(item, 150), { width: 4, height: 4 });
  const origin = getTokenGridOrigin(item, 150);
  assert.ok(Math.abs(origin.x - (-140)) < 1e-8);
  assert.ok(Math.abs(origin.y - (-130)) < 1e-8);
  assert.deepEqual(worldToCell({ x: 75, y: -75 }, 150), { x: 0, y: -1 });
});

test("grid snapping uses centers for odd sizes and corners for even sizes", async () => {
  for (const [width, corners] of [[150, false], [300, true]]) {
    const token = await toTokenCellInfo(image("a", { image: { width, height: width } }), 150,
      async (position, distance, useCorners, useCenter) => {
        assert.deepEqual([distance, useCorners, useCenter], [1, corners, !corners]);
        return position;
      });
    assert.equal(token.flankCells.length, (width / 150) ** 2);
  }
});

test("scene state excludes hidden items, includes mounts on request, and sorts tokens", async () => {
  const items = [image("z"), image("a", { layer: "MOUNT" }), image("hidden", { visible: false })];
  const snap = async (position) => position;
  assert.deepEqual((await getTokenState(items, 150, snap, "ptu", false)).map((token) => token.id), ["z"]);
  assert.deepEqual((await getTokenState(items, 150, snap, "dnd", true)).map((token) => token.id), ["a", "z"]);
});

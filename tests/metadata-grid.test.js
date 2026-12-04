import { test } from "node:test";
import assert from "node:assert/strict";
import { getTokenGridOrigin, getTokenSizeInCells, toTokenCellInfo, worldToCell } from "../src/grid.js";
import { getTokenState, getTokenInputSignature } from "../src/scene-state.js";
import { getCombatPermissions, getFlankedMetadataChanges, migrateCombatMetadata, updateTokenMetadata } from "../src/items.js";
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

test("token edits preserve foreign data and respect layer/visibility filters", async () => {
  const { obr, state, key } = mockObr();
  state.items = [
    image("character", { metadata: { foreign: 42, [key]: { canBeFlanked: false, isFlanked: false } } }),
    image("mount", { layer: "MOUNT" }), image("hidden", { visible: false }), image("map", { layer: "MAP" }),
  ];
  await updateTokenMetadata(obr, state.items.map((item) => item.id), { team: "team2", canBeFlanked: true }, false);
  assert.deepEqual(state.items[0].metadata, {
    foreign: 42, [key]: { team: "team2", canFlank: true, canBeFlanked: true, isFlanked: false },
  });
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
  items[0].metadata[key].canBeFlanked = false;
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

test("tokens with both permissions disabled stay editable and clear stale flanking", async () => {
  const { obr, state, key } = mockObr();
  state.items = [
    image("target", { metadata: { [key]: { team: "team1", isFlanked: true } } }),
    image("left", { position: { x: -150, y: 0 } }),
    image("right", { position: { x: 150, y: 0 } }),
  ];
  const snap = async (position) => position;
  for (const ruleset of ["ptu", "dnd"]) {
    const signature = getTokenInputSignature(state.items, false);
    await updateTokenMetadata(obr, ["target"], { canFlank: false, canBeFlanked: false });
    assert.notEqual(getTokenInputSignature(state.items, false), signature);
    let tokens = await getTokenState(state.items, 150, snap, ruleset, false);
    assert.equal(tokens.length, 3);
    assert.equal(tokens.find((token) => token.id === "target").canFlank, false);
    assert.equal(tokens.find((token) => token.id === "target").canBeFlanked, false);
    assert.equal(tokens.find((token) => token.id === "target").flanked, false);
    assert.ok(getFlankedMetadataChanges(state.items, tokens).includes("target"));
    await updateTokenMetadata(obr, ["target"], { canFlank: true, canBeFlanked: true });
    assert.equal(state.items[0].metadata[key].team, "team1");
    assert.equal(getTokenInputSignature(state.items, false), signature);
    tokens = await getTokenState(state.items, 150, snap, ruleset, false);
    assert.equal(tokens.find((token) => token.id === "target").flanked, true);
  }
});

test("legacy flags are written as new permissions and removed without losing other data", async () => {
  const { obr, state, key } = mockObr();
  for (const [legacy, expected] of [
    [{}, { canFlank: true, canBeFlanked: true }],
    [{ immune: true }, { canFlank: true, canBeFlanked: false }],
    [{ inactive: true }, { canFlank: false, canBeFlanked: false }],
    [{ inactive: true, immune: true }, { canFlank: false, canBeFlanked: false }],
    [{ inactive: true, immune: true, canFlank: true, canBeFlanked: true }, { canFlank: true, canBeFlanked: true }],
  ]) {
    const item = image("token", { metadata: { foreign: 42, [key]: { team: "team2", ...legacy } } });
    state.items = [item];
    await migrateCombatMetadata(obr, state.items);
    assert.deepEqual(getCombatPermissions(item), expected);
    if ("immune" in legacy || "inactive" in legacy) {
      assert.deepEqual(item.metadata, { foreign: 42, [key]: { team: "team2", ...expected } });
    }
    await updateTokenMetadata(obr, ["token"], { canFlank: !expected.canFlank });
    assert.deepEqual(item.metadata, { foreign: 42, [key]: { team: "team2", ...expected, canFlank: !expected.canFlank } });
    await updateTokenMetadata(obr, ["token"], { canBeFlanked: !expected.canBeFlanked });
    assert.deepEqual(getCombatPermissions(item), { canFlank: !expected.canFlank, canBeFlanked: !expected.canBeFlanked });
  }
});

test("permissions persist on mounts without changing their team", async () => {
  const { obr, state, key } = mockObr();
  state.items = [image("mount", { layer: "MOUNT", metadata: { [key]: { team: "team2", immune: true } } })];
  await updateTokenMetadata(obr, ["mount"], { canFlank: false });
  assert.deepEqual(state.items[0].metadata[key], { team: "team2", canFlank: false, canBeFlanked: false });
  const tokens = await getTokenState(state.items, 150, async (position) => position, "ptu", true);
  assert.equal(tokens[0].canFlank, false);
  assert.equal(tokens[0].canBeFlanked, false);
  assert.equal(tokens[0].flanked, false);
});

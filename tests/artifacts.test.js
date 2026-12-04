import { test } from "node:test";
import assert from "node:assert/strict";
import { createArtifactSync } from "../src/artifacts.js";
import { mockObr } from "./helpers.js";

function fixture() {
  const { obr, state, key } = mockObr([]);
  let nextId = 0;
  const writes = [];
  const ownEvents = [];
  // Minimal implementation of the SDK builder's fluent interface.
  function builder(type) {
    const item = { id: String(nextId++), type };
    const proxy = new Proxy({}, { get: (_, property) => property === "build"
      ? () => item : (value) => { item[property] = value; return proxy; } });
    return proxy;
  }
  const artifacts = createArtifactSync(obr, {
    buildShape: () => builder("SHAPE"), buildImage: () => builder("IMAGE"),
  });
  obr.scene.items.getItems = async (filter) => state.items.filter(filter);
  obr.scene.items.addItems = async (items) => {
    writes.push("add");
    state.items.push(...items);
    ownEvents.push(artifacts.needsRefresh(state.items));
  };
  obr.scene.items.deleteItems = async (ids) => {
    writes.push("delete");
    state.items = state.items.filter((item) => !ids.includes(item.id));
    ownEvents.push(artifacts.needsRefresh(state.items));
  };
  const snapshot = {
    tokens: [{ id: "token", name: "Token", team: "team1", flanked: true,
      size: { width: 1, height: 1 }, dimensions: { width: 150, height: 150 },
      origin: { x: 75, y: 75 }, position: { x: 0, y: 0 } }],
    dpi: 150, settings: { showHitboxes: true }, isCurrent: () => true,
  };
  return { artifacts, snapshot, state, key, writes, ownEvents, obr };
}

test("icons/hitboxes retain their metadata, attachment, and geometry", async () => {
  const { artifacts, snapshot, state, key, ownEvents } = fixture();
  await artifacts.sync(snapshot);
  const [icon, hitbox] = state.items;
  assert.deepEqual(icon.metadata[key], { flankedIcon: true, flankedIconTokenId: "token" });
  assert.deepEqual(hitbox.metadata[key], { hitbox: true, hitboxTokenId: "token" });
  assert.equal(icon.attachedTo, "token");
  assert.equal(hitbox.attachedTo, "token");
  assert.equal(hitbox.width, 150);
  assert.equal(hitbox.height, 150);
  assert.deepEqual(hitbox.position, { x: 0, y: 0 });
  assert.deepEqual(icon.position, { x: 97.5, y: 0 });
  assert.equal(icon.scale.x, 0.35);
  assert.deepEqual(ownEvents, [false, false]);
  assert.equal(artifacts.needsRefresh(state.items), false);
});

test("movement keeps attachments; resizing updates them; deleted artifacts are repaired", async () => {
  const { artifacts, snapshot, state, writes } = fixture();
  await artifacts.sync(snapshot);
  snapshot.tokens[0].position.x += 150;
  snapshot.tokens[0].origin.x += 150;
  await artifacts.sync(snapshot);
  assert.equal(writes.length, 2);
  snapshot.tokens[0].size.width = 2;
  await artifacts.sync(snapshot);
  assert.equal(writes.length, 6);
  state.items = [];
  assert.equal(artifacts.needsRefresh(state.items), true);
  await artifacts.sync(snapshot);
  assert.equal(state.items.length, 2);
});

test("disabling hitboxes and clearing flanking removes generated items", async () => {
  const { artifacts, snapshot, state } = fixture();
  await artifacts.sync(snapshot);
  snapshot.settings.showHitboxes = false;
  snapshot.tokens[0].flanked = false;
  await artifacts.sync(snapshot);
  assert.deepEqual(state.items, []);
  assert.equal(artifacts.needsRefresh([]), false);
});

test("disabling both permissions removes decorations; enabling either restores hitboxes", async () => {
  const { artifacts, snapshot, state } = fixture();
  await artifacts.sync(snapshot);
  assert.equal(state.items.length, 2);
  snapshot.tokens[0].canFlank = false;
  snapshot.tokens[0].canBeFlanked = false;
  snapshot.tokens[0].flanked = false;
  await artifacts.sync(snapshot);
  assert.deepEqual(state.items, []);
  snapshot.tokens[0].canFlank = true;
  await artifacts.sync(snapshot);
  assert.equal(state.items.length, 1);
  snapshot.tokens[0].canFlank = false;
  snapshot.tokens[0].canBeFlanked = true;
  await artifacts.sync(snapshot);
  assert.equal(state.items.length, 1);
  snapshot.tokens[0].flanked = true;
  await artifacts.sync(snapshot);
  assert.equal(state.items.length, 2);
});

test("a failed write is retried and an invalidated scene stops further writes", async () => {
  const { artifacts, snapshot, state, obr } = fixture();
  const addItems = obr.scene.items.addItems;
  obr.scene.items.addItems = async () => { throw new Error("rate limit"); };
  await assert.rejects(artifacts.sync(snapshot), /rate limit/);
  obr.scene.items.addItems = addItems;
  await artifacts.sync(snapshot);
  assert.equal(state.items.length, 2);
  artifacts.reset();
  let valid = true;
  snapshot.isCurrent = () => valid;
  obr.scene.items.deleteItems = async () => { valid = false; state.items = []; };
  await artifacts.sync(snapshot);
  assert.deepEqual(state.items, []);
});

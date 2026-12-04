import { METADATA_KEY } from "../src/constants.js";

export function image(id = "token", overrides = {}) {
  return {
    id, name: id, type: "IMAGE", layer: "CHARACTER", visible: true,
    position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 },
    image: { width: 150, height: 150 }, grid: { dpi: 150, offset: { x: 0, y: 0 } },
    metadata: {}, ...overrides,
  };
}

export function mockObr(items = [image()]) {
  const callbacks = {};
  const listen = (event) => (callback) => {
    callbacks[event] = callback;
    return () => { delete callbacks[event]; };
  };
  const state = { items, metadata: {}, role: "GM", ready: true, reads: 0, snaps: 0 };
  const obr = {
    room: {
      getMetadata: async () => state.metadata,
      setMetadata: async (patch) => {
        Object.assign(state.metadata, patch);
        callbacks.settings?.(state.metadata);
      },
      onMetadataChange: listen("settings"),
    },
    player: { getRole: async () => state.role, onChange: listen("player") },
    scene: {
      isReady: async () => state.ready,
      onReadyChange: listen("ready"),
      grid: {
        getDpi: async () => 150, getType: async () => "SQUARE",
        snapPosition: async (position) => { state.snaps += 1; return position; },
        onChange: listen("grid"),
      },
      items: {
        getItems: async () => { state.reads += 1; return structuredClone(state.items); },
        updateItems: async (filter, update) => {
          update(state.items.filter((item) => typeof filter === "function" ? filter(item) : filter.includes(item.id)));
          callbacks.items?.(state.items);
        },
        onChange: listen("items"),
      },
    },
  };
  return { obr, state, callbacks, key: METADATA_KEY };
}

export function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

export const settle = () => new Promise((resolve) => setImmediate(resolve));

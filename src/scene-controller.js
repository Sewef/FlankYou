import { getTokenInputSignature, getTokenState } from "./scene-state.js";
import { readSettings } from "./settings.js";

// Both extension frames observe the same inputs. Only the background writes scene items.
export function watchScene(obr, {
  onChange,
  onStatus = () => {},
  onSettings = () => {},
  onReset = () => {},
  needsRefresh = () => false,
}) {
  let settings = readSettings();
  let isGm = false;
  let ready = false;
  let stopped = false;
  let generation = 0;
  let signature = null;
  let gridSignature = null;
  let pending = null;
  let queued = false;
  let retryTimer;
  let sceneListeners = [];
  const listeners = [];
  const active = () => isGm && ready && !stopped;

  function invalidate() {
    generation += 1;
    signature = null;
    onReset();
  }

  function report(error) {
    const name = error?.error?.name ?? error?.name;
    if (name === "RateLimitHit" && active()) {
      retryTimer ??= setTimeout(() => {
        retryTimer = undefined;
        refresh(true);
      }, 500);
    } else if (name !== "MissingDataError") {
      console.warn("[Flank U] Scene refresh failed", error);
    }
  }

  function refresh(force = false) {
    if (force) invalidate();
    if (!active()) return Promise.resolve();
    queued = true;
    pending ??= Promise.resolve().then(async () => {
      try {
        while (queued && active()) {
          queued = false;
          const version = generation;
          try {
            const [items, dpi, type] = await Promise.all([
              obr.scene.items.getItems(), obr.scene.grid.getDpi(), obr.scene.grid.getType(),
            ]);
            if (version !== generation || !active()) continue;
            const currentSettings = settings;
            gridSignature = JSON.stringify([dpi, type]);
            signature = getTokenInputSignature(items, settings.mountsCanFlank);
            const tokens = await getTokenState(
              items, dpi, (...args) => obr.scene.grid.snapPosition(...args),
              settings.ruleset, settings.mountsCanFlank,
            );
            const isCurrent = () => version === generation && active();
            if (isCurrent()) await onChange({ items, tokens, dpi, type, settings: currentSettings, isCurrent });
          } catch (error) {
            if (version === generation) report(error);
          }
        }
      } finally {
        pending = null;
      }
    });
    return pending;
  }

  function updateStatus(nextIsGm, nextReady) {
    isGm = nextIsGm;
    ready = nextReady;
    invalidate();
    sceneListeners.forEach((unsubscribe) => unsubscribe());
    sceneListeners = [];
    clearTimeout(retryTimer);
    retryTimer = undefined;
    onStatus({ isGm, ready });
    if (!active()) return;
    sceneListeners = [
      obr.scene.grid.onChange((grid) => {
        if (JSON.stringify([grid.dpi, grid.type]) !== gridSignature) refresh(true);
      }),
      obr.scene.items.onChange((items) => {
        const changed = getTokenInputSignature(items, settings.mountsCanFlank) !== signature;
        const repair = needsRefresh(items);
        if (changed) generation += 1;
        if (changed || repair) {
          refresh();
        }
      }),
    ];
    refresh();
  }

  function updateSettings(metadata) {
    const next = readSettings(metadata);
    if (JSON.stringify(next) === JSON.stringify(settings)) return;
    settings = next;
    onSettings(settings);
    refresh(true);
  }

  async function start() {
    try {
      const [metadata, role, sceneReady] = await Promise.all([
        obr.room.getMetadata(), obr.player.getRole(), obr.scene.isReady(),
      ]);
      if (stopped) return;
      settings = readSettings(metadata);
      onSettings(settings);
      listeners.push(
        obr.room.onMetadataChange(updateSettings),
        obr.player.onChange((player) => {
          if ((player.role === "GM") !== isGm) updateStatus(player.role === "GM", ready);
        }),
        obr.scene.onReadyChange((value) => {
          if (value !== ready) updateStatus(isGm, value);
        }),
      );
      updateStatus(role === "GM", sceneReady);
      await pending;
    } catch (error) {
      report(error);
    }
  }

  function stop() {
    stopped = true;
    invalidate();
    clearTimeout(retryTimer);
    [...listeners, ...sceneListeners].forEach((unsubscribe) => unsubscribe());
  }

  return { start, refresh, stop };
}

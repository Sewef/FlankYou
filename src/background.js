import OBR, { buildImage, buildShape } from "@owlbear-rodeo/sdk";

import {
  EXTENSION_ID,
  FLANKED_ICON_IMAGE,
  FLANKED_ICON_GRID,
  METADATA_FIELDS,
  METADATA_KEY,
  REFRESH_CHANNEL,
  TEAM_COLORS,
  TEAM_DEFAULT,
  normalizeRuleset,
} from "./constants.js";
import { getTokenState, getTokenInputSignature } from "./scene-state.js";
import {
  ensureExtensionMetadata,
  isFlankableImage,
  isFlankUFlankedIcon,
  isFlankUHitbox,
} from "./items.js";

let gridDpi = 150;
let gridType = null;
let isGm = false;
let sceneReady = false;
let engineActive = false;
let activeRuleset = normalizeRuleset();
let activeMountsCanFlank = false;
let showHitboxes = false;
let unsubscribeItems = null;
let unsubscribeGrid = null;
let unsubscribeRoomMetadata = null;
let unsubscribePlayer = null;
let unsubscribeSceneReady = null;
let unsubscribeRefresh = null;
let refreshPromise = null;
let refreshQueued = false;
let retryTimer = null;
let isSyncingArtifacts = false;
let lastTokenInputSignature = null;
let lastHitboxSignature = null;
let lastFlankedIconSignature = null;
let lastFlankedMetadataSignature = null;
let expectedArtifactSignature = "";

if (OBR.isAvailable) {
  OBR.onReady(setup);
}

async function setup() {
  try {
    await registerContextMenu();

    unsubscribeRoomMetadata = OBR.room.onMetadataChange(handleRoomMetadataChange);
    unsubscribePlayer = OBR.player.onChange((player) => handleRoleChange(player.role));
    unsubscribeSceneReady = OBR.scene.onReadyChange(handleSceneReady);
    unsubscribeRefresh = OBR.broadcast.onMessage(REFRESH_CHANNEL, () => {
      resetSyncSignatures();
      refreshTokenPositions();
    });

    const [metadata, role, ready] = await Promise.all([
      OBR.room.getMetadata(),
      OBR.player.getRole(),
      OBR.scene.isReady(),
    ]);

    handleRoomMetadataChange(metadata, false);
    isGm = role === "GM";
    sceneReady = ready;
    await updateEngineState();
  } catch (error) {
    handleObrError(error, "setup");
  }
}

function handleRoleChange(role) {
  const nextIsGm = role === "GM";

  if (nextIsGm === isGm) {
    return;
  }

  isGm = nextIsGm;
  updateEngineState();
}

function handleSceneReady(ready) {
  if (ready === sceneReady) {
    return;
  }

  sceneReady = ready;
  updateEngineState();
}

async function updateEngineState() {
  const shouldRun = isGm && sceneReady;

  if (shouldRun === engineActive) {
    return;
  }

  engineActive = shouldRun;

  if (!engineActive) {
    stopSceneListeners();
    resetSyncSignatures();
    return;
  }

  try {
    await refreshGrid();

    if (!engineActive) {
      return;
    }

    unsubscribeGrid = OBR.scene.grid.onChange(handleGridChange);
    unsubscribeItems = OBR.scene.items.onChange(handleItemsChange);
    resetSyncSignatures();
    await refreshTokenPositions();
  } catch (error) {
    handleObrError(error, "updateEngineState");
  }
}

function stopSceneListeners() {
  unsubscribeItems?.();
  unsubscribeItems = null;
  unsubscribeGrid?.();
  unsubscribeGrid = null;

  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

async function refreshGrid() {
  [gridDpi, gridType] = await Promise.all([
    OBR.scene.grid.getDpi(),
    OBR.scene.grid.getType(),
  ]);
}

function handleGridChange(grid) {
  if (grid.dpi === gridDpi && grid.type === gridType) {
    return;
  }

  gridDpi = grid.dpi;
  gridType = grid.type;
  resetSyncSignatures();
  refreshTokenPositions();
}

function handleRoomMetadataChange(metadata, refresh = true) {
  const extensionMetadata = metadata?.[METADATA_KEY];
  const nextRuleset = normalizeRuleset(extensionMetadata?.[METADATA_FIELDS.ruleset]);
  const nextMountsCanFlank = extensionMetadata?.[METADATA_FIELDS.mountsCanFlank] === true;
  const nextShowHitboxes = extensionMetadata?.[METADATA_FIELDS.showHitboxes] === true;

  if (
    nextRuleset === activeRuleset &&
    nextMountsCanFlank === activeMountsCanFlank &&
    nextShowHitboxes === showHitboxes
  ) {
    return;
  }

  activeRuleset = nextRuleset;
  activeMountsCanFlank = nextMountsCanFlank;
  showHitboxes = nextShowHitboxes;
  resetSyncSignatures();

  if (refresh) {
    refreshTokenPositions();
  }
}

function handleItemsChange(items) {
  const tokenSignature = getTokenInputSignature(items, activeMountsCanFlank);
  const artifactSignature = getArtifactSignature(items);
  const tokenChanged = tokenSignature !== lastTokenInputSignature;
  const artifactsChanged = artifactSignature !== expectedArtifactSignature;

  if (!tokenChanged && (!artifactsChanged || isSyncingArtifacts)) {
    return;
  }

  if (artifactsChanged && !isSyncingArtifacts) {
    lastHitboxSignature = null;
    lastFlankedIconSignature = null;
  }

  lastTokenInputSignature = tokenSignature;
  refreshTokenPositions();
}

function refreshTokenPositions() {
  if (!engineActive) {
    return Promise.resolve();
  }

  refreshQueued = true;

  if (!refreshPromise) {
    refreshPromise = drainTokenRefreshes();
  }

  return refreshPromise;
}

async function drainTokenRefreshes() {
  try {
    while (refreshQueued && engineActive) {
      refreshQueued = false;
      await performTokenRefresh();
    }
  } finally {
    refreshPromise = null;
  }
}

async function performTokenRefresh() {
  try {
    if (!engineActive || !(await OBR.scene.isReady())) {
      return;
    }

    await refreshGrid();
    const items = await OBR.scene.items.getItems();
    lastTokenInputSignature = getTokenInputSignature(items, activeMountsCanFlank);

    const tokens = await getTokenState(
      items,
      gridDpi,
      (...args) => OBR.scene.grid.snapPosition(...args),
      activeRuleset,
      activeMountsCanFlank,
    );

    await syncFlankedMetadata(tokens);
    expectedArtifactSignature = getExpectedArtifactSignature(tokens);
    isSyncingArtifacts = true;

    try {
      await syncFlankedIcons(tokens);
      await syncHitboxes(tokens);
    } finally {
      isSyncingArtifacts = false;
    }
  } catch (error) {
    handleObrError(error, "refreshTokenPositions");
  }
}

async function syncFlankedMetadata(tokens) {
  const nextSignature = tokens
    .map((token) => `${token.id}:${token.flanked}`)
    .sort()
    .join("|");

  if (nextSignature === lastFlankedMetadataSignature) {
    return;
  }

  const flankedById = new Map(tokens.map((token) => [token.id, token.flanked]));

  await OBR.scene.items.updateItems(
    (item) => {
      const currentValue = item.metadata?.[METADATA_KEY]?.[METADATA_FIELDS.isFlanked];
      const nextValue = flankedById.get(item.id) ?? false;

      return (
        isFlankableImage(item, true) &&
        (flankedById.has(item.id) || currentValue === true) &&
        currentValue !== nextValue
      );
    },
    (items) => {
      for (const item of items) {
        const metadata = ensureExtensionMetadata(item);
        metadata[METADATA_FIELDS.isFlanked] = flankedById.get(item.id) ?? false;
      }
    },
  );

  lastFlankedMetadataSignature = nextSignature;
}

async function syncFlankedIcons(tokens) {
  const flankedTokens = tokens.filter((token) => token.flanked);
  const nextSignature = flankedTokens
    .map((token) => [
      token.id,
      token.name,
      token.size.width,
      token.size.height,
      token.dimensions.width,
      token.dimensions.height,
      token.origin.x - token.position.x,
      token.origin.y - token.position.y,
      gridDpi,
    ].join(":"))
    .sort()
    .join("|");

  if (nextSignature === lastFlankedIconSignature) {
    return;
  }

  await replaceItems(isFlankUFlankedIcon, flankedTokens.map(buildFlankedIcon));
  lastFlankedIconSignature = nextSignature;
}

async function syncHitboxes(tokens) {
  const nextSignature = showHitboxes
    ? tokens
        .map((token) => {
          return [
            token.id,
            token.name,
            token.team,
            token.size.width,
            token.size.height,
            gridDpi,
          ].join(":");
        })
        .sort()
        .join("|")
    : "hidden";

  if (nextSignature === lastHitboxSignature) {
    return;
  }

  await replaceItems(isFlankUHitbox, showHitboxes ? tokens.map(buildTokenHitbox) : []);
  lastHitboxSignature = nextSignature;
}

async function replaceItems(filter, replacements) {
  const existing = await OBR.scene.items.getItems(filter);

  if (existing.length) {
    await OBR.scene.items.deleteItems(existing.map((item) => item.id));
  }

  if (replacements.length) {
    await OBR.scene.items.addItems(replacements);
  }
}

function getArtifactSignature(items) {
  return items
    .flatMap((item) => {
      const metadata = item.metadata?.[METADATA_KEY];

      if (metadata?.[METADATA_FIELDS.hitbox] === true) {
        return [`hitbox:${metadata[METADATA_FIELDS.hitboxTokenId] ?? ""}`];
      }

      if (metadata?.[METADATA_FIELDS.flankedIcon] === true) {
        return [`icon:${metadata[METADATA_FIELDS.flankedIconTokenId] ?? ""}`];
      }

      return [];
    })
    .sort()
    .join("|");
}

function getExpectedArtifactSignature(tokens) {
  const entries = tokens.filter((token) => token.flanked).map((token) => `icon:${token.id}`);

  if (showHitboxes) {
    entries.push(...tokens.map((token) => `hitbox:${token.id}`));
  }

  return entries.sort().join("|");
}

function buildTokenHitbox(token) {
  const color = TEAM_COLORS[token.team] ?? TEAM_COLORS[TEAM_DEFAULT];
  const width = token.size.width * gridDpi;
  const height = token.size.height * gridDpi;

  return buildShape()
    .name(`Flank U Hitbox: ${token.name}`)
    .layer("DRAWING")
    .position({
      x: token.origin.x - width / 2,
      y: token.origin.y - height / 2,
    })
    .width(width)
    .height(height)
    .fillColor(color)
    .fillOpacity(0.28)
    .strokeColor(color)
    .strokeOpacity(0.9)
    .strokeWidth(3)
    .disableHit(true)
    .locked(true)
    .attachedTo(token.id)
    .metadata({
      [METADATA_KEY]: {
        [METADATA_FIELDS.hitbox]: true,
        [METADATA_FIELDS.hitboxTokenId]: token.id,
      },
    })
    .build();
}

function buildFlankedIcon(token) {
  const tokenWidth = Math.max(token.dimensions.width, gridDpi);
  const tokenHeight = Math.max(token.dimensions.height, gridDpi);
  const iconSize = Math.min(token.size.width, token.size.height) * gridDpi * 0.35;
  const iconScale = iconSize / gridDpi;
  const tokenLeft = token.origin.x - tokenWidth / 2;
  const tokenTop = token.origin.y - tokenHeight / 2;

  return buildImage(FLANKED_ICON_IMAGE, FLANKED_ICON_GRID)
    .name(`Flank U Icon: ${token.name}`)
    .layer("ATTACHMENT")
    .position({
      x: tokenLeft + tokenWidth - iconSize,
      y: tokenTop,
    })
    .scale({ x: iconScale, y: iconScale })
    .disableHit(true)
    .locked(true)
    .attachedTo(token.id)
    .disableAttachmentBehavior(["ROTATION", "VISIBLE", "COPY", "SCALE"])
    .metadata({
      [METADATA_KEY]: {
        [METADATA_FIELDS.flankedIcon]: true,
        [METADATA_FIELDS.flankedIconTokenId]: token.id,
      },
    })
    .build();
}

async function registerContextMenu() {
  await OBR.contextMenu.create({
    id: `${EXTENSION_ID}/context-menu`,
    icons: [
      {
        icon: "/icon.svg",
        label: "Flank U",
        filter: { min: 1, roles: ["GM"] },
      },
    ],
    embed: {
      url: "/context-menu.html",
      height: 150,
    },
  });
}

function resetSyncSignatures() {
  lastTokenInputSignature = null;
  lastHitboxSignature = null;
  lastFlankedIconSignature = null;
  lastFlankedMetadataSignature = null;
  expectedArtifactSignature = "";
}

function handleObrError(error, source) {
  const name = error?.error?.name ?? error?.name;

  if (name === "RateLimitHit") {
    scheduleRetry();
    return;
  }

  if (name !== "MissingDataError") {
    console.warn(`[Flank U background] ${source} failed`, error);
  }
}

function scheduleRetry() {
  if (retryTimer !== null || !engineActive) {
    return;
  }

  retryTimer = setTimeout(() => {
    retryTimer = null;
    resetSyncSignatures();
    refreshTokenPositions();
  }, 500);
}

window.addEventListener("pagehide", () => {
  stopSceneListeners();
  unsubscribeRoomMetadata?.();
  unsubscribePlayer?.();
  unsubscribeSceneReady?.();
  unsubscribeRefresh?.();
});

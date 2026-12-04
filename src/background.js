import OBR, { buildImage, buildShape } from "@owlbear-rodeo/sdk";
import { EXTENSION_ID, REFRESH_CHANNEL } from "./constants.js";
import { createArtifactSync } from "./artifacts.js";
import {
  ensureExtensionMetadata, getFlankedMetadataChanges, hasLegacyCombatMetadata, migrateCombatMetadata,
} from "./items.js";
import { watchScene } from "./scene-controller.js";

const artifacts = createArtifactSync(OBR, { buildImage, buildShape });
const scene = watchScene(OBR, {
  onChange: async (state) => {
    if (await migrateCombatMetadata(OBR, state.items)) {
      // Re-read migrated data before writing computed states or decorations.
      scene.refresh();
      return;
    }
    const ids = getFlankedMetadataChanges(state.items, state.tokens);
    if (ids.length) {
      const flanked = new Map(state.tokens.map((token) => [token.id, token.flanked]));
      await OBR.scene.items.updateItems(ids, (items) => {
        for (const item of items) {
          ensureExtensionMetadata(item).isFlanked = flanked.get(item.id) ?? false;
        }
      });
    }
    if (state.isCurrent()) await artifacts.sync(state);
  },
  onReset: artifacts.reset,
  needsRefresh: (items) => items.some(hasLegacyCombatMetadata) || artifacts.needsRefresh(items),
});
let unsubscribeRefresh;

if (OBR.isAvailable) OBR.onReady(async () => {
  try {
    await OBR.contextMenu.create({
      id: `${EXTENSION_ID}/context-menu`,
      icons: [{ icon: "/icon.svg", label: "Flank U", filter: { min: 1, roles: ["GM"] } }],
      embed: { url: "/context-menu.html", height: 190 },
    });
    unsubscribeRefresh = OBR.broadcast.onMessage(REFRESH_CHANNEL, () => scene.refresh(true));
    await scene.start();
  } catch (error) {
    console.warn("[Flank U] Background setup failed", error);
  }
});

window.addEventListener("pagehide", () => {
  scene.stop();
  unsubscribeRefresh?.();
});

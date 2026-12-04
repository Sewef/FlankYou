import { METADATA_KEY, normalizeTeam } from "./constants.js";

export function isFlankableImage(item, includeMounts = false) {
  return (
    item.type === "IMAGE" &&
    item.visible &&
    (item.layer === "CHARACTER" || (includeMounts && item.layer === "MOUNT"))
  );
}

export function getTeam(item) {
  return normalizeTeam(getExtensionMetadata(item)?.team);
}

export function getCombatPermissions(item) {
  const metadata = getExtensionMetadata(item);
  return {
    canFlank: metadata?.canFlank !== false,
    canBeFlanked: metadata?.canBeFlanked !== false,
  };
}

export function hasLegacyCombatMetadata(item) {
  const metadata = getExtensionMetadata(item);
  return metadata != null && ("immune" in metadata || "inactive" in metadata);
}

function migrateCombatPermissions(item) {
  if (!hasLegacyCombatMetadata(item)) return;
  const metadata = getExtensionMetadata(item);
  if (typeof metadata.canFlank !== "boolean") metadata.canFlank = metadata.inactive !== true;
  if (typeof metadata.canBeFlanked !== "boolean") {
    metadata.canBeFlanked = metadata.inactive !== true && metadata.immune !== true;
  }
  delete metadata.immune;
  delete metadata.inactive;
}

export async function migrateCombatMetadata(obr, items) {
  const ids = items.filter(hasLegacyCombatMetadata).map((item) => item.id);
  if (!ids.length) return false;
  await obr.scene.items.updateItems(ids, (drafts) => drafts.forEach(migrateCombatPermissions));
  return true;
}

export function getExtensionMetadata(item) {
  return item.metadata?.[METADATA_KEY];
}

export function ensureExtensionMetadata(item) {
  item.metadata ??= {};
  return item.metadata[METADATA_KEY] ??= {};
}

export function isFlankUHitbox(item) {
  return getExtensionMetadata(item)?.hitbox === true;
}

export function isFlankUFlankedIcon(item) {
  return getExtensionMetadata(item)?.flankedIcon === true;
}

export async function updateTokenMetadata(obr, ids, patch, includeMounts = true) {
  if (!ids?.length || !(await obr.scene.isReady())) return;
  await obr.scene.items.updateItems(
    (item) => ids.includes(item.id) && isFlankableImage(item, includeMounts),
    (items) => {
      for (const item of items) {
        migrateCombatPermissions(item);
        const metadata = ensureExtensionMetadata(item);
        if ("canFlank" in patch || "canBeFlanked" in patch) {
          Object.assign(metadata, getCombatPermissions(item));
        }
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined) delete metadata[key];
          else metadata[key] = value;
        }
      }
    },
  );
}

export function getFlankedMetadataChanges(items, tokens) {
  const flankedById = new Map(tokens.map((token) => [token.id, token.flanked]));
  return items.filter((item) => {
    const current = item.metadata?.[METADATA_KEY]?.isFlanked;
    return isFlankableImage(item, true) &&
      (flankedById.has(item.id) || current === true) &&
      current !== (flankedById.get(item.id) ?? false);
  }).map((item) => item.id);
}

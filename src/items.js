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

export function isImmune(item) {
  return getExtensionMetadata(item)?.immune === true;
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
        const metadata = ensureExtensionMetadata(item);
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

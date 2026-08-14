import { isFlanked } from "./flanking.js";
import { toTokenCellInfo } from "./grid.js";
import { getTeam, isFlankableImage, isImmune } from "./items.js";

export async function getTokenState(items, gridDpi, snapPosition, ruleset, includeMounts) {
  const flankableItems = items.filter((item) => isFlankableImage(item, includeMounts));
  const tokens = await Promise.all(
    flankableItems.map((item) => toTokenCellInfo(item, gridDpi, snapPosition)),
  );

  return tokens
    .map((token) => ({
      ...token,
      flanked: isFlanked(token, tokens, ruleset),
    }))
    .sort(compareTokenInfo);
}

export function getTokenInputSignature(items, includeMounts) {
  return items
    .filter((item) => isFlankableImage(item, includeMounts))
    .map((item) => {
      return JSON.stringify([
        item.id,
        item.name,
        item.position.x,
        item.position.y,
        item.rotation,
        item.scale.x,
        item.scale.y,
        item.image.width,
        item.image.height,
        item.grid.dpi,
        item.grid.offset.x,
        item.grid.offset.y,
        getTeam(item),
        isImmune(item),
      ]);
    })
    .sort()
    .join("|");
}

function compareTokenInfo(a, b) {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

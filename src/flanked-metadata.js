import { METADATA_FIELDS, METADATA_KEY } from "./constants.js";
import { isFlankableImage } from "./items.js";

export function getFlankedMetadataChanges(items, tokens) {
  const flankedById = new Map(tokens.map((token) => [token.id, token.flanked]));
  return items.filter((item) => {
    const current = item.metadata?.[METADATA_KEY]?.[METADATA_FIELDS.isFlanked];
    return isFlankableImage(item, true) &&
      (flankedById.has(item.id) || current === true) &&
      current !== (flankedById.get(item.id) ?? false);
  }).map((item) => item.id);
}

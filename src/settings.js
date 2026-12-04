import { METADATA_KEY, normalizeRuleset } from "./constants.js";

export function readSettings(metadata) {
  const settings = metadata?.[METADATA_KEY];
  return {
    ruleset: normalizeRuleset(settings?.ruleset),
    mountsCanFlank: settings?.mountsCanFlank === true,
    showHitboxes: settings?.showHitboxes === true,
  };
}

export async function saveSettings(obr, patch) {
  const metadata = await obr.room.getMetadata();
  await obr.room.setMetadata({
    [METADATA_KEY]: { ...metadata?.[METADATA_KEY], ...patch },
  });
}

import { FLANKED_ICON_IMAGE, FLANKED_ICON_GRID, METADATA_KEY, TEAM_COLORS, TEAM_DEFAULT } from "./constants.js";
import { getExtensionMetadata, isFlankUFlankedIcon, isFlankUHitbox } from "./items.js";

// Cache geometry so moving a token does not recreate its attached decorations.
export function createArtifactSync(obr, { buildImage, buildShape }) {
  const signatures = new Map();
  let expected = "";
  let expectedHitboxes = new Map();
  let syncing = false;

  function needsRefresh(items) {
    if (syncing) return false;
    const actual = items.flatMap((item) => {
      const metadata = getExtensionMetadata(item);
      if (metadata?.hitbox === true) return [`hitbox:${metadata.hitboxTokenId ?? ""}`];
      if (metadata?.flankedIcon === true) return [`icon:${metadata.flankedIconTokenId ?? ""}`];
      return [];
    }).sort().join("|");
    if (actual !== expected) {
      signatures.clear();
      return true;
    }
    const distorted = items.some((item) => {
      if (!isFlankUHitbox(item)) return false;
      const size = expectedHitboxes.get(getExtensionMetadata(item).hitboxTokenId);
      return size && (item.width !== size.width || item.height !== size.height ||
        (item.scale?.x ?? 1) !== 1 || (item.scale?.y ?? 1) !== 1 ||
        !item.disableAttachmentBehavior?.includes("SCALE"));
    });
    if (distorted) signatures.delete("hitboxes");
    return distorted;
  }

  async function sync({ tokens, dpi, settings, isCurrent }) {
    const flanked = tokens.filter((token) => token.flanked);
    const hitboxes = settings.showHitboxes
      ? tokens.filter((token) => token.canFlank !== false || token.canBeFlanked !== false) : [];
    expectedHitboxes = new Map(hitboxes.map((token) => [token.id, {
      width: token.size.width * dpi, height: token.size.height * dpi,
    }]));
    expected = [
      ...flanked.map((token) => `icon:${token.id}`),
      ...hitboxes.map((token) => `hitbox:${token.id}`),
    ].sort().join("|");
    const groups = [
      ["icons", flanked, isFlankUFlankedIcon, buildFlankedIcon, (token) => [
        token.rotation, token.scale.x, token.scale.y,
        token.origin.x - token.position.x, token.origin.y - token.position.y,
      ]],
      ["hitboxes", hitboxes, isFlankUHitbox, buildTokenHitbox, (token) => [
        token.team, token.dimensions.width, token.dimensions.height,
        token.origin.x - token.position.x, token.origin.y - token.position.y,
      ]],
    ];
    syncing = true;
    try {
      for (const [key, items, filter, build, geometry] of groups) {
        if (!isCurrent()) return;
        const signature = JSON.stringify(items.map((token) => [
          token.id, token.name, token.size.width, token.size.height, dpi, ...geometry(token),
        ]).sort((a, b) => a[0].localeCompare(b[0])));
        if (signatures.get(key) === signature) continue;
        const existing = await obr.scene.items.getItems(filter);
        if (!isCurrent()) return;
        if (existing.length) await obr.scene.items.deleteItems(existing.map((item) => item.id));
        if (!isCurrent()) return;
        if (items.length) await obr.scene.items.addItems(items.map((token) => build(token, dpi)));
        if (isCurrent()) signatures.set(key, signature);
      }
    } finally {
      syncing = false;
    }
  }

  function buildTokenHitbox(token, gridDpi) {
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
      // Geometry is computed from occupied grid cells, not inherited image scale.
      .disableAttachmentBehavior(["SCALE"])
      .metadata({
        [METADATA_KEY]: {
          hitbox: true,
          hitboxTokenId: token.id,
        },
      })
      .build();
  }

  function buildFlankedIcon(token, gridDpi) {
    // Keep the marker on the cell footprint, independently of the image bounds.
    const tokenWidth = token.size.width * gridDpi;
    const tokenHeight = token.size.height * gridDpi;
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
          flankedIcon: true,
          flankedIconTokenId: token.id,
        },
      })
      .build();
  }

  return { sync, needsRefresh, reset: () => signatures.clear() };
}

import "./style.css";
import OBR from "@owlbear-rodeo/sdk";

import {
  EXTENSION_ID,
  METADATA_FIELDS,
  METADATA_KEY,
  REFRESH_CHANNEL,
  RULESET_LABELS,
  RULESETS,
  TEAM_COLORS,
  TEAM_LABELS,
  TEAMS,
  normalizeRuleset,
  normalizeTeam,
} from "./constants.js";
import { formatCell } from "./cells.js";
import { escapeHtml } from "./html.js";
import { ensureExtensionMetadata, isFlankableImage } from "./items.js";
import { getTokenInputSignature, getTokenState } from "./scene-state.js";
import { applyTheme } from "./theme.js";

let gridDpi = 150;
let gridType = null;
let unsubscribeItems = null;
let unsubscribeGrid = null;
let unsubscribeRoomMetadata = null;
let unsubscribeTheme = null;
let unsubscribeSceneReady = null;
let isUpdatingTeam = false;
let isUpdatingImmune = false;
let refreshPromise = null;
let refreshQueued = false;
let lastTokenInputSignature = null;
let activeTeam = normalizeTeam(localStorage.getItem(`${EXTENSION_ID}/active-team`));
let activeRuleset = normalizeRuleset();
let activeMountsCanFlank = false;
let showHitboxes = false;

document.querySelector("#app").innerHTML = `
  <main class="panel">
    <header class="header">
      <div>
        <p class="eyebrow">Flank You for Playing</p>
        <div class="header-controls">
          <button id="refresh" type="button">Refresh</button>
          <label class="option-toggle">
            <input id="show-hitbox" type="checkbox" />
            Hitboxes
          </label>
          <label class="option-toggle">
            <input id="mounts-can-flank" type="checkbox" />
            Mounts can flank
          </label>
          <label class="ruleset-control">
            <span>Rules</span>
            <select id="ruleset">
              ${RULESETS.map((ruleset) => {
                return `
                  <option value="${ruleset}" ${ruleset === activeRuleset ? "selected" : ""}>
                    ${RULESET_LABELS[ruleset]}
                  </option>
                `;
              }).join("")}
            </select>
          </label>
        </div>
      </div>
    </header>

    <nav class="team-tabs" aria-label="Team tabs">
      ${TEAMS.map((team) => {
        return `
          <button
            type="button"
            data-team-tab="${team}"
            style="--team-color: ${TEAM_COLORS[team]}"
          >
            ${TEAM_LABELS[team]}
            <span id="team-count-${team}">0</span>
          </button>
        `;
      }).join("")}
    </nav>

    <section class="token-list" aria-label="Token cell positions">
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Team</th>
            <th>Imm.</th>
            <th>Flanked</th>
            <th>Pos.</th>
            <th>Size</th>
          </tr>
        </thead>
        <tbody id="token-rows"><tr></tr></tbody>
      </table>
    </section>
  </main>
`;

const tokenRowsEl = document.querySelector("#token-rows");
const showHitboxEl = document.querySelector("#show-hitbox");
const rulesetEl = document.querySelector("#ruleset");
const mountsCanFlankEl = document.querySelector("#mounts-can-flank");
const teamTabsEl = document.querySelector(".team-tabs");

document.querySelector("#refresh").addEventListener("click", handleManualRefresh);
tokenRowsEl.addEventListener("change", handleTableChange);
teamTabsEl.addEventListener("click", handleTeamTabClick);
showHitboxEl.addEventListener("change", handleShowHitboxChange);
rulesetEl.addEventListener("change", handleRulesetChange);
mountsCanFlankEl.addEventListener("change", handleMountsCanFlankChange);
updateActiveTab();

if (OBR.isAvailable) {
  OBR.onReady(setup);
}

async function setup() {
  applyTheme(await OBR.theme.getTheme());
  unsubscribeTheme = OBR.theme.onChange(applyTheme);

  if ((await OBR.player.getRole()) !== "GM") {
    renderNoGmMessage();
    return;
  }

  handleRoomMetadataChange(await OBR.room.getMetadata(), false);
  unsubscribeRoomMetadata = OBR.room.onMetadataChange(handleRoomMetadataChange);

  unsubscribeSceneReady = OBR.scene.onReadyChange(handleSceneReady);
  await handleSceneReady(await OBR.scene.isReady());
}

function renderNoGmMessage() {
  document.querySelector("#app").innerHTML = `
    <main class="no-gm-panel">GM access required.</main>
  `;
}

async function handleSceneReady(ready) {
  unsubscribeItems?.();
  unsubscribeItems = null;
  unsubscribeGrid?.();
  unsubscribeGrid = null;
  lastTokenInputSignature = null;

  if (!ready) {
    renderTokens([]);
    return;
  }

  await refreshGrid();
  unsubscribeGrid = OBR.scene.grid.onChange(handleGridChange);
  unsubscribeItems = OBR.scene.items.onChange(handleItemsChange);
  await refreshTokenPositions();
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
  lastTokenInputSignature = null;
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
  rulesetEl.value = activeRuleset;
  mountsCanFlankEl.checked = activeMountsCanFlank;
  showHitboxEl.checked = showHitboxes;
  lastTokenInputSignature = null;

  if (refresh) {
    refreshTokenPositions();
  }
}

function handleItemsChange(items) {
  const nextSignature = getTokenInputSignature(items, activeMountsCanFlank);

  if (nextSignature === lastTokenInputSignature) {
    return;
  }

  lastTokenInputSignature = nextSignature;
  refreshTokenPositions();
}

function refreshTokenPositions() {
  refreshQueued = true;

  if (!refreshPromise) {
    refreshPromise = drainTokenRefreshes();
  }

  return refreshPromise;
}

async function drainTokenRefreshes() {
  try {
    while (refreshQueued) {
      refreshQueued = false;
      await performTokenRefresh();
    }
  } finally {
    refreshPromise = null;
  }
}

async function performTokenRefresh() {
  try {
    if (!(await OBR.scene.isReady())) {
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
    renderTokens(tokens);
  } catch (error) {
    handleObrError(error, "refreshTokenPositions");
  }
}

async function handleManualRefresh() {
  lastTokenInputSignature = null;

  try {
    await Promise.all([
      refreshTokenPositions(),
      OBR.broadcast.sendMessage(REFRESH_CHANNEL, { type: "refresh" }, { destination: "LOCAL" }),
    ]);
  } catch (error) {
    handleObrError(error, "handleManualRefresh");
  }
}

function handleTeamTabClick(event) {
  const button = event.target.closest("[data-team-tab]");

  if (!button) {
    return;
  }

  activeTeam = normalizeTeam(button.dataset.teamTab);
  localStorage.setItem(`${EXTENSION_ID}/active-team`, activeTeam);
  updateActiveTab();
  refreshTokenPositions();
}

async function handleShowHitboxChange() {
  showHitboxes = showHitboxEl.checked;
  await setRoomSettings({ [METADATA_FIELDS.showHitboxes]: showHitboxes });
}

async function handleRulesetChange() {
  activeRuleset = normalizeRuleset(rulesetEl.value);
  await setRoomSettings({ [METADATA_FIELDS.ruleset]: activeRuleset });
  lastTokenInputSignature = null;
  await refreshTokenPositions();
}

async function handleMountsCanFlankChange() {
  activeMountsCanFlank = mountsCanFlankEl.checked;
  await setRoomSettings({ [METADATA_FIELDS.mountsCanFlank]: activeMountsCanFlank });
  lastTokenInputSignature = null;
  await refreshTokenPositions();
}

async function handleTableChange(event) {
  try {
    const immuneToggle = event.target.closest("[data-immune-toggle]");
    const teamSelect = event.target.closest("[data-team-toggle]");

    if (immuneToggle && !isUpdatingImmune) {
      await setImmune([immuneToggle.dataset.tokenId], immuneToggle.checked);
      return;
    }

    if (teamSelect && !isUpdatingTeam) {
      await setTeam([teamSelect.dataset.tokenId], teamSelect.value);
    }
  } catch (error) {
    handleObrError(error, "handleTableChange");
  }
}

async function setTeam(ids, team) {
  if (!ids.length || !TEAMS.includes(team) || !(await OBR.scene.isReady())) {
    return;
  }

  isUpdatingTeam = true;

  try {
    await OBR.scene.items.updateItems(
      (item) => ids.includes(item.id) && isFlankableImage(item, activeMountsCanFlank),
      (items) => {
        for (const item of items) {
          ensureExtensionMetadata(item)[METADATA_FIELDS.team] = team;
        }
      },
    );
    await refreshTokenPositions();
  } finally {
    isUpdatingTeam = false;
  }
}

async function setImmune(ids, immune) {
  if (!ids.length || !(await OBR.scene.isReady())) {
    return;
  }

  isUpdatingImmune = true;

  try {
    await OBR.scene.items.updateItems(
      (item) => ids.includes(item.id) && isFlankableImage(item, activeMountsCanFlank),
      (items) => {
        for (const item of items) {
          const metadata = ensureExtensionMetadata(item);

          if (immune) {
            metadata[METADATA_FIELDS.immune] = true;
          } else {
            delete metadata[METADATA_FIELDS.immune];
          }
        }
      },
    );
    await refreshTokenPositions();
  } finally {
    isUpdatingImmune = false;
  }
}

async function setRoomSettings(settings) {
  const metadata = await OBR.room.getMetadata();

  await OBR.room.setMetadata({
    [METADATA_KEY]: {
      ...(metadata?.[METADATA_KEY] ?? {}),
      ...settings,
    },
  });
}

function renderTokens(tokens) {
  updateActiveTab();
  updateTeamCounts(tokens);
  const visibleTokens = tokens.filter((token) => token.team === activeTeam);

  if (!visibleTokens.length) {
    tokenRowsEl.innerHTML = `
      <tr>
        <td colspan="6" class="empty">No ${TEAM_LABELS[activeTeam]} tokens found.</td>
      </tr>
    `;
    return;
  }

  tokenRowsEl.innerHTML = visibleTokens.map(renderTokenRow).join("");
}

function renderTokenRow(token) {
  return `
    <tr>
      <td><strong>${escapeHtml(token.name)}</strong></td>
      <td>
        <select data-team-toggle data-token-id="${escapeHtml(token.id)}">
          ${TEAMS.map((team) => {
            return `
              <option value="${team}" ${token.team === team ? "selected" : ""}>
                ${TEAM_LABELS[team]}
              </option>
            `;
          }).join("")}
        </select>
      </td>
      <td>
        <label class="immune-toggle">
          <input
            data-immune-toggle
            data-token-id="${escapeHtml(token.id)}"
            type="checkbox"
            ${token.immune ? "checked" : ""}
          />
        </label>
      </td>
      <td>${renderStatus(token.flanked)}</td>
      <td>${formatCell(token.anchor)}</td>
      <td>${token.size.width}x${token.size.height}</td>
    </tr>
  `;
}

function renderStatus(value) {
  return `
    <span class="status ${value ? "yes" : "no"}">
      ${value ? "Y" : "N"}
    </span>
  `;
}

function updateTeamCounts(tokens) {
  for (const team of TEAMS) {
    const countEl = document.querySelector(`#team-count-${team}`);

    if (countEl) {
      countEl.textContent = String(tokens.filter((token) => token.team === team).length);
    }
  }
}

function updateActiveTab() {
  for (const button of teamTabsEl.querySelectorAll("[data-team-tab]")) {
    button.classList.toggle("active", button.dataset.teamTab === activeTeam);
  }
}

function handleObrError(error, source) {
  const name = error?.error?.name ?? error?.name;

  if (name !== "MissingDataError" && name !== "RateLimitHit") {
    console.warn(`[Flank U] ${source} failed`, error);
  }
}

window.addEventListener("pagehide", () => {
  unsubscribeItems?.();
  unsubscribeGrid?.();
  unsubscribeRoomMetadata?.();
  unsubscribeTheme?.();
  unsubscribeSceneReady?.();
});

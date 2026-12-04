import "./style.css";
import OBR from "@owlbear-rodeo/sdk";
import {
  EXTENSION_ID, REFRESH_CHANNEL, RULESET_LABELS, RULESETS,
  TEAM_COLORS, TEAM_LABELS, TEAMS, normalizeTeam,
} from "./constants.js";
import { formatCell } from "./cells.js";
import { escapeHtml, renderOptions } from "./html.js";
import { updateTokenMetadata } from "./items.js";
import { watchScene } from "./scene-controller.js";
import { saveSettings } from "./settings.js";
import { applyTheme } from "./theme.js";

const rows = document.querySelector("#token-rows");
const tabs = document.querySelector(".team-tabs");
const controls = document.querySelector(".header-controls");
let activeTeam = normalizeTeam(localStorage.getItem(`${EXTENSION_ID}/active-team`));
let tokens = [];
let settings;
let settingsWrite = Promise.resolve();
let unsubscribeTheme;

const scene = watchScene(OBR, {
  onChange: (state) => { tokens = state.tokens; renderTokens(); },
  onSettings: (value) => {
    settings = value;
    for (const control of controls.querySelectorAll("[data-setting]")) {
      control[control.type === "checkbox" ? "checked" : "value"] = value[control.dataset.setting];
    }
  },
  onStatus: ({ isGm, ready }) => {
    document.querySelector(".panel").hidden = !isGm;
    document.querySelector(".no-gm-panel").hidden = isGm;
    if (!isGm || !ready) { tokens = []; renderTokens(); }
  },
});

// Only dynamic content is generated here; the panel itself lives in index.html.
document.querySelector("#ruleset").innerHTML = renderOptions(RULESETS, RULESET_LABELS, RULESETS[0]);
tabs.innerHTML = TEAMS.map((team) => `
  <button type="button" data-team-tab="${team}" style="--team-color: ${TEAM_COLORS[team]}">
    ${TEAM_LABELS[team]} <span id="team-count-${team}">0</span>
  </button>
`).join("");
renderTokens();

if (OBR.isAvailable) OBR.onReady(async () => {
  try {
    applyTheme(await OBR.theme.getTheme());
    unsubscribeTheme = OBR.theme.onChange(applyTheme);
    await scene.start();
  } catch (error) { report(error); }
});

controls.addEventListener("change", (event) => {
  const control = event.target.closest("[data-setting]");
  if (!control) return;
  const patch = { [control.dataset.setting]: control.type === "checkbox" ? control.checked : control.value };
  // Serialize read/merge/write so rapid setting changes cannot overwrite each other.
  settingsWrite = settingsWrite.then(() => saveSettings(OBR, patch)).catch(report);
});

document.querySelector("#refresh").addEventListener("click", async () => {
  try {
    await Promise.all([
      scene.refresh(true),
      OBR.broadcast.sendMessage(REFRESH_CHANNEL, { type: "refresh" }, { destination: "LOCAL" }),
    ]);
  } catch (error) { report(error); }
});

tabs.addEventListener("click", (event) => {
  const button = event.target.closest("[data-team-tab]");
  if (!button) return;
  activeTeam = normalizeTeam(button.dataset.teamTab);
  localStorage.setItem(`${EXTENSION_ID}/active-team`, activeTeam);
  renderTokens();
});

rows.addEventListener("change", async (event) => {
  const control = event.target.closest("[data-token-id]");
  if (!control) return;
  const patch = control.matches("[data-team-toggle]")
    ? { team: normalizeTeam(control.value) }
    : { [control.dataset.tokenField]: control.checked };
  control.disabled = true;
  try {
    await updateTokenMetadata(OBR, [control.dataset.tokenId], patch, settings.mountsCanFlank);
    await scene.refresh();
  } catch (error) { report(error); }
  finally { control.disabled = false; }
});

function renderTokens() {
  for (const button of tabs.querySelectorAll("[data-team-tab]")) {
    const team = button.dataset.teamTab;
    button.classList.toggle("active", team === activeTeam);
    button.querySelector("span").textContent = tokens.filter((token) => token.team === team).length;
  }
  rows.innerHTML = tokens.filter((token) => token.team === activeTeam).map((token) => `
    <tr class="${!token.canFlank && !token.canBeFlanked ? "out-of-combat" : ""}">
      <td><strong>${escapeHtml(token.name)}</strong></td>
      <td><select data-team-toggle data-token-id="${escapeHtml(token.id)}">
        ${renderOptions(TEAMS, TEAM_LABELS, token.team)}
      </select></td>
      <td><label class="token-toggle" title="Can flank">
        <input data-token-id="${escapeHtml(token.id)}" data-token-field="canFlank"
          aria-label="Can flank: ${escapeHtml(token.name)}" type="checkbox" ${token.canFlank ? "checked" : ""} />
      </label></td>
      <td><label class="token-toggle" title="Can be flanked">
        <input data-token-id="${escapeHtml(token.id)}" data-token-field="canBeFlanked"
          aria-label="Can be flanked: ${escapeHtml(token.name)}" type="checkbox" ${token.canBeFlanked ? "checked" : ""} />
      </label></td>
      <td><span class="status ${token.flanked ? "yes" : "no"}">${token.flanked ? "Y" : "N"}</span></td>
      <td>${formatCell(token.anchor)}</td>
      <td>${token.size.width}x${token.size.height}</td>
    </tr>
  `).join("") || `<tr><td colspan="7" class="empty">No ${TEAM_LABELS[activeTeam]} tokens found.</td></tr>`;
}

function report(error) { console.warn("[Flank U] Panel action failed", error); }

window.addEventListener("pagehide", () => {
  scene.stop();
  unsubscribeTheme?.();
});

import OBR from "@owlbear-rodeo/sdk";

import "./context-menu.css";

import { TEAMS, TEAM_COLORS, TEAM_LABELS, normalizeTeam } from "./constants.js";
import { getCombatPermissions, isFlankableImage, updateTokenMetadata } from "./items.js";
import { applyTheme } from "./theme.js";

document.querySelector("#context-menu").innerHTML = `
  <section class="context-menu-panel">
    ${TEAMS.map((team) => `
        <button type="button" data-team="${team}" style="--team-color: ${TEAM_COLORS[team]}">
          <span aria-hidden="true"></span>
          ${TEAM_LABELS[team]}
        </button>
      `).join("")}
    <label class="token-control">
      <input data-token-field="canFlank" type="checkbox" disabled />
      Can flank
    </label>
    <label class="token-control">
      <input data-token-field="canBeFlanked" type="checkbox" disabled />
      Can be flanked
    </label>
    <p id="context-menu-message">Choose a team for the selected token(s).</p>
  </section>
`;

const menuEl = document.querySelector("#context-menu");
const messageEl = document.querySelector("#context-menu-message");
const toggles = menuEl.querySelectorAll("[data-token-field]");
let unsubscribeTheme;

if (OBR.isAvailable) {
  OBR.onReady(async () => {
    try {
      applyTheme(await OBR.theme.getTheme());
      unsubscribeTheme = OBR.theme.onChange(applyTheme);
      await syncSelection();
    } catch (error) {
      console.warn("[Flank U] Menu setup failed", error);
    }
  });
}

menuEl.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-team]");

  if (!button) {
    return;
  }

  await updateSelectedTokens({ team: normalizeTeam(button.dataset.team) });
});

menuEl.addEventListener("change", async (event) => {
  const control = event.target.closest("[data-token-field]");
  if (!control) return;
  await updateSelectedTokens({ [control.dataset.tokenField]: control.checked });
});

async function syncSelection() {
  const ids = await OBR.player.getSelection();
  const items = ids?.length && await OBR.scene.isReady()
    ? await OBR.scene.items.getItems((item) => ids.includes(item.id) && isFlankableImage(item, true))
    : [];
  for (const control of toggles) {
    const count = items.filter((item) => getCombatPermissions(item)[control.dataset.tokenField]).length;
    control.checked = items.length > 0 && count === items.length;
    control.indeterminate = count > 0 && count < items.length;
    control.disabled = items.length === 0;
  }
}

async function updateSelectedTokens(patch) {
  try {
    const ids = await OBR.player.getSelection();

    if (!ids?.length) {
      messageEl.textContent = "No selected token.";
      return;
    }

    await updateTokenMetadata(OBR, ids, patch);
    await syncSelection();
    messageEl.textContent = `${ids.length} token(s) updated.`;
  } catch (error) {
    console.warn("[Flank U] Token update failed", error);
    messageEl.textContent = "Could not update selected tokens.";
  }
}

window.addEventListener("pagehide", () => unsubscribeTheme?.());

import OBR from "@owlbear-rodeo/sdk";

import "./context-menu.css";

import { TEAMS, TEAM_COLORS, TEAM_LABELS, normalizeTeam } from "./constants.js";
import { updateTokenMetadata } from "./items.js";
import { applyTheme } from "./theme.js";

document.querySelector("#context-menu").innerHTML = `
  <section class="context-menu-panel">
    ${TEAMS.map((team) => `
        <button type="button" data-team="${team}" style="--team-color: ${TEAM_COLORS[team]}">
          <span aria-hidden="true"></span>
          ${TEAM_LABELS[team]}
        </button>
      `).join("")}
    <label class="immune-control">
      <input id="immune-toggle" type="checkbox" />
      Immune to flank
    </label>
    <p id="context-menu-message">Choose a team for the selected token(s).</p>
  </section>
`;

const menuEl = document.querySelector("#context-menu");
const messageEl = document.querySelector("#context-menu-message");
const immuneToggleEl = document.querySelector("#immune-toggle");
let unsubscribeTheme;

if (OBR.isAvailable) {
  OBR.onReady(async () => {
    try {
      applyTheme(await OBR.theme.getTheme());
      unsubscribeTheme = OBR.theme.onChange(applyTheme);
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

immuneToggleEl.addEventListener("change", async () => {
  await updateSelectedTokens({ immune: immuneToggleEl.checked ? true : undefined });
});

async function updateSelectedTokens(patch) {
  try {
    const ids = await OBR.player.getSelection();

    if (!ids?.length) {
      messageEl.textContent = "No selected token.";
      return;
    }

    await updateTokenMetadata(OBR, ids, patch);
    messageEl.textContent = `${ids.length} token(s) updated.`;
  } catch (error) {
    console.warn("[Flank U] Token update failed", error);
    messageEl.textContent = "Could not update selected tokens.";
  }
}

window.addEventListener("pagehide", () => unsubscribeTheme?.());

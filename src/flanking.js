import { formatCell, getAdjacentCells } from "./cells.js";
import { RULESET_DND, RULESET_PTU } from "./constants.js";

export function isFlanked(token, tokens, ruleset = RULESET_PTU) {
  if (token.canBeFlanked === false) return false;
  const adjacent = getAdjacentCells(token.flankCells);
  const candidates = tokens
    .filter((other) => other.canFlank !== false && other.id !== token.id && other.team !== token.team)
    .map((enemy) => ({
      enemy,
      cells: [...new Map(enemy.flankCells
        .filter((cell) => adjacent.has(formatCell(cell)))
        .map((cell) => [formatCell(cell), cell])).values()],
    }))
    .filter((candidate) => candidate.cells.length > 0);
  if (candidates.length < 2) return false;

  if (ruleset === RULESET_DND) return isFlankedDnd(token, candidates);
  const longestSide = Math.max(token.size.width, token.size.height);
  return longestSide >= 1 && longestSide <= 4 && hasValidFlankSet(candidates, longestSide + 1);
}

function isFlankedDnd(token, candidates) {
  const xs = token.flankCells.map((cell) => cell.x);
  const ys = token.flankCells.map((cell) => cell.y);
  const bounds = { minX: Math.min(...xs) - 0.5, maxX: Math.max(...xs) + 0.5,
    minY: Math.min(...ys) - 0.5, maxY: Math.max(...ys) + 0.5 };
  const regions = candidates.map(({ cells }) => cells.map((cell) => ({
    x: axisRegion(cell.x, bounds.minX, bounds.maxX),
    y: axisRegion(cell.y, bounds.minY, bounds.maxY),
  })).filter((region) => region.x !== 0 || region.y !== 0));

  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      if (candidates[i].enemy.team === candidates[j].enemy.team &&
        regions[i].some((a) => regions[j].some((b) => a.x === -b.x && a.y === -b.y))) {
        return true;
      }
    }
  }
  return false;
}

function axisRegion(value, min, max) {
  return value < min ? -1 : value > max ? 1 : 0;
}

// PTU requires enough contacts from at least two attackers. Adjacent allies
// cannot contribute together, so consider compatible subsets of attackers.
function hasValidFlankSet(candidates, required, selected = [], contacts = 0, index = 0) {
  if (selected.length >= 2 && contacts >= required) return true;
  for (let i = index; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const compatible = selected.every(({ enemy }) =>
      enemy.team !== candidate.enemy.team || !areAdjacent(enemy, candidate.enemy));
    if (compatible && hasValidFlankSet(candidates, required, [...selected, candidate],
      contacts + candidate.cells.length, i + 1)) return true;
  }
  return false;
}

function areAdjacent(a, b) {
  const adjacent = getAdjacentCells(a.flankCells);
  return b.flankCells.some((cell) => adjacent.has(formatCell(cell)));
}

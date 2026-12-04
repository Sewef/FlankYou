import { test } from "node:test";
import assert from "node:assert/strict";
import { isFlanked } from "../src/flanking.js";

function token(id, x, y, team = "red", width = 1, height = width) {
  return { id, team, size: { width, height }, flankCells: Array.from(
    { length: width * height }, (_, i) => ({ x: x + i % width, y: y + Math.floor(i / width) }),
  ) };
}

for (const ruleset of ["ptu", "dnd"]) {
  test(`${ruleset}: flank permissions are independent`, () => {
    const target = token("target", 0, 0, "blue");
    const a = token("a", -1, 0);
    const b = token("b", 1, 0);
    assert.equal(isFlanked({ ...target, canBeFlanked: false }, [a, b], ruleset), false);
    assert.equal(isFlanked({ ...target, canFlank: false }, [a, b], ruleset), true);
    assert.equal(isFlanked(target, [a, { ...b, canFlank: false }], ruleset), false);
    assert.equal(isFlanked(target, [a, { ...b, canBeFlanked: false }], ruleset), true);
    assert.equal(isFlanked({ ...target, canFlank: false, canBeFlanked: false }, [a, b], ruleset), false);
  });

  test(`${ruleset}: opposite enemies flank; protected targets and allies do not`, () => {
    const target = token("target", 0, 0, "blue");
    const a = token("a", -1, 0);
    const b = token("b", 1, 0);
    assert.equal(isFlanked(target, [target, a, b], ruleset), true);
    assert.equal(isFlanked(target, [target, a], ruleset), false);
    assert.equal(isFlanked({ ...target, canBeFlanked: false }, [a, b], ruleset), false);
    assert.equal(isFlanked(target, [a, { ...b, team: "blue" }], ruleset), false);
  });
}

test("DnD: attackers must be allies on opposite sides or opposite corners", () => {
  const target = token("target", 0, 0, "blue");
  assert.equal(isFlanked(target, [token("a", -1, 0), token("b", 1, 0, "green")], "dnd"), false);
  assert.equal(isFlanked(target, [token("a", -1, -1), token("b", 1, 1)], "dnd"), true);
  assert.equal(isFlanked(target, [token("a", -1, 0), token("b", 1, 1)], "dnd"), false);
});

test("PTU: adjacent allies cannot contribute together; different teams can", () => {
  const target = token("target", 0, 0, "blue");
  const a = token("a", -1, 0);
  const b = token("b", -1, 1);
  assert.equal(isFlanked(target, [a, b], "ptu"), false);
  assert.equal(isFlanked(target, [a, { ...b, team: "green" }], "ptu"), true);
});

test("PTU: large targets need more contacts from at least two attackers", () => {
  const target = token("target", 0, 0, "blue", 2);
  const a = token("a", -1, 0);
  const b = token("b", 2, 0);
  assert.equal(isFlanked(target, [a, b], "ptu"), false);
  assert.equal(isFlanked(target, [token("large", -2, 0, "red", 2), b], "ptu"), true);
  assert.equal(isFlanked(target, [token("large", -2, 0, "red", 2)], "ptu"), false);
  assert.equal(isFlanked(token("huge", 0, 0, "blue", 5), [a, b], "ptu"), false);
});

test("overlapping or distant tokens do not supply contacts", () => {
  const target = token("target", 0, 0, "blue");
  for (const ruleset of ["ptu", "dnd"]) {
    assert.equal(isFlanked(target, [token("overlap", 0, 0), token("far", 3, 0)], ruleset), false);
  }
});

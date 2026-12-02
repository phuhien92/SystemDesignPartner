// Intent source: SYST-31 approved orb_eyes spec — glance for 1200 ms while listening or speaking, reduced motion cuts only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blinkOpenness, eyePose, GLANCE_GAZE } from "../../src/shared/lib/orb/eyePose.ts";

const motion = { reduced: false, glancing: false };

test("a canvas edit makes the eyes look at the drawing only while listening or you are speaking", () => {
  const g = { ...motion, glancing: true };
  for (const s of ["listening", "you"] as const) {
    const p = eyePose(s, 0, g);
    assert.deepEqual([p.gx, p.gy], [GLANCE_GAZE.x, GLANCE_GAZE.y]);
  }
  for (const s of ["thinking", "interviewer", "muted", "off", "connecting"] as const) {
    assert.notDeepEqual([eyePose(s, 0, g).gx, eyePose(s, 0, g).gy], [-5, -4.5]);
  }
});

test("thinking looks up and aside with unequal lids; explaining shows arcs", () => {
  const t = eyePose("thinking", 0, motion);
  assert.deepEqual([t.gx, t.gy], [5, -6]);
  assert.deepEqual(t.open, [0.85, 0.7]);
  assert.equal(eyePose("interviewer", 0, motion).arc, 1);
});

test("reduced motion parks loops and ignores the glance", () => {
  const r = { reduced: true, glancing: true };
  assert.deepEqual(eyePose("you", 700, r), eyePose("you", 0, r));
  assert.equal(eyePose("you", 700, r).dy, 0);
  assert.equal(eyePose("listening", 0, r).gx, 0);
  assert.notEqual(eyePose("connecting", 700, motion).gx, eyePose("connecting", 0, motion).gx);
});

test("a blink shuts at its midpoint and is open outside its duration", () => {
  assert.equal(blinkOpenness(104, 208), 0);
  assert.equal(blinkOpenness(0, 208), 1);
  assert.equal(blinkOpenness(208, 208), 1);
});

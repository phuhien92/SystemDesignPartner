// Intent source: SYST-31 approved orb_eyes spec — glance to (-5, -4.5) while listening or you are speaking,
// reduced motion cuts only, blinks of 208 and 600 ms that close over 40% and reopen over 60%, 300 ms startle.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blinkOpenness, eyePose, eyeSize, startleAmount } from "../../src/shared/lib/orb/eyePose.ts";

const motion = { reduced: false, glancing: false };
const gaze = (s: Parameters<typeof eyePose>[0], o: Parameters<typeof eyePose>[2]) => {
  const p = eyePose(s, 0, o);
  return [p.gx, p.gy];
};

test("a canvas edit makes the eyes look at the drawing only while listening or you are speaking", () => {
  const g = { ...motion, glancing: true };
  assert.deepEqual(gaze("listening", g), [-5, -4.5]);
  assert.deepEqual(gaze("you", g), [-5, -4.5]);
  assert.deepEqual(gaze("thinking", g), [5, -6]);
  assert.deepEqual(gaze("interviewer", g), [0, -1]);
  assert.deepEqual(gaze("muted", g), [0, 4]);
  assert.deepEqual(gaze("off", g), [0, 3]);
  assert.deepEqual(gaze("connecting", g), [0, 1]);
});

test("thinking looks up and aside with unequal lids; explaining shows arcs", () => {
  const t = eyePose("thinking", 0, motion);
  assert.deepEqual(t.open, [0.85, 0.7]);
  assert.equal(eyePose("interviewer", 0, motion).arc, 1);
});

test("reduced motion parks loops but still cuts to the drawing glance", () => {
  const r = { reduced: true, glancing: false };
  assert.equal(eyePose("you", 700, r).dy, 0);
  assert.equal(eyePose("connecting", 700, r).gx, 0);
  assert.deepEqual(gaze("listening", { reduced: true, glancing: true }), [-5, -4.5]);
  assert.notEqual(eyePose("connecting", 700, motion).gx, eyePose("connecting", 0, motion).gx);
});

test("a blink is 40% closing and 60% reopening, for both blink lengths", () => {
  for (const [ms, closed] of [[208, 83.2], [600, 240]] as const) {
    assert.equal(blinkOpenness(0, ms), 1);
    assert.equal(blinkOpenness(closed, ms), 0);
    assert.ok(Math.abs(blinkOpenness(closed / 2, ms) - 0.5) < 1e-9);
    assert.ok(Math.abs(blinkOpenness(closed + (ms - closed) / 2, ms) - 0.5) < 1e-9);
    assert.equal(blinkOpenness(ms, ms), 1);
  }
});

test("the startle is full at the cut-in and gone after 300 ms", () => {
  assert.equal(startleAmount(0), 1);
  assert.equal(startleAmount(150), 0.5);
  assert.equal(startleAmount(300), 0);
});

test("pose scale resizes the open eye only: a shut lid stays 11 by 3.2 and an open eye is 9 by 9 times scale", () => {
  assert.deepEqual(eyeSize(0, 0, 1.18), { w: 11, h: 3.2 });
  assert.deepEqual(eyeSize(1, 1, 1.18), { w: 11, h: 3.2 });
  const open = eyeSize(1, 0, 1.18);
  assert.ok(Math.abs(open.w - 10.62) < 1e-9 && Math.abs(open.h - 10.62) < 1e-9);
});

test("the startle pulse enlarges an open dot and an arc by 25% but leaves a shut lid alone", () => {
  assert.deepEqual(eyeSize(0, 0, 1, 1.25), { w: 11, h: 3.2 });
  assert.deepEqual(eyeSize(1, 0, 1, 1.25), { w: 11.25, h: 11.25 });
  assert.deepEqual(eyeSize(1, 1, 1, 1.25), { w: 13.75, h: 4 });
});

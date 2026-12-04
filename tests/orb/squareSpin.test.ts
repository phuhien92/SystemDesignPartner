// Intent source: SYST-105 approved plan and the captain's settings — the corner bot's squares turn in opposite
// directions, one turn per 15 s while listening, 5x that while someone talks, still when muted, easing in 600 ms.
import assert from "node:assert/strict";
import { test } from "node:test";
import { INNER_START_DEG, OUTER_START_DEG, REST_POSE, stepSpin, swellScale, isSettled } from "../../src/shared/lib/orb/squareSpin.ts";

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not near ${b}`);

test("listening at rest speed turns the outer square 360 degrees clockwise and the inner 360 the other way in 15 s", () => {
  const p = stepSpin({ ...REST_POSE, speed: 1 }, "listening", 15_000);
  near(p.outer, OUTER_START_DEG + 360);
  near(p.inner, INNER_START_DEG - 360);
});

test("speed eases toward 5x for a talking state: after 600 ms it has covered 1 - 1/e of the way", () => {
  const p = stepSpin(REST_POSE, "interviewer", 600);
  near(p.speed, 5 * (1 - Math.exp(-1)));
});

test("a muted orb brakes to a stop and then counts as settled", () => {
  let p = { ...REST_POSE, speed: 1 };
  for (let i = 0; i < 600; i++) p = stepSpin(p, "muted", 16);
  assert.ok(isSettled(p, "muted"));
  assert.ok(!isSettled({ ...REST_POSE, speed: 1 }, "muted"));
});

test("the squares swell 4% at the top of the 1.4 s cycle while talking, and not at all otherwise", () => {
  near(swellScale(1, 700), 1.04);
  near(swellScale(1, 0), 1);
  near(swellScale(0, 700), 1);
});

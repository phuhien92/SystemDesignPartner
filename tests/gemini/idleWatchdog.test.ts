// Intent source: SYST-60 part 4 — at End, stop waiting for transcription when nothing arrives for 20 s.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  startIdleWatchdog,
  TRANSCRIPTION_IDLE_LIMIT_MS,
  TranscriptionIdleError,
} from "../../src/shared/lib/gemini/idleWatchdog.ts";

test("the idle limit is 20 seconds", () => {
  assert.equal(TRANSCRIPTION_IDLE_LIMIT_MS, 20_000);
});

test("fires once when nothing arrives for the limit", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let idle = 0;
  startIdleWatchdog(20_000, () => idle++);
  t.mock.timers.tick(19_999);
  assert.equal(idle, 0);
  t.mock.timers.tick(1);
  assert.equal(idle, 1);
  t.mock.timers.tick(60_000);
  assert.equal(idle, 1);
});

test("each message restarts the countdown, so a slow but live stream is not cut off", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let idle = 0;
  const dog = startIdleWatchdog(20_000, () => idle++);
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(19_000);
    dog.touch();
  }
  assert.equal(idle, 0);
  t.mock.timers.tick(20_000);
  assert.equal(idle, 1);
});

test("stop prevents firing, and touch after stop does not revive it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let idle = 0;
  const dog = startIdleWatchdog(20_000, () => idle++);
  dog.stop();
  dog.touch();
  t.mock.timers.tick(60_000);
  assert.equal(idle, 0);
});

test("the idle error names the seconds waited", () => {
  const err = new TranscriptionIdleError(20_000);
  assert.equal(err.name, "TranscriptionIdleError");
  assert.match(err.message, /20 seconds/);
});

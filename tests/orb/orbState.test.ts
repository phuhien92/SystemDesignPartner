// Intent source: SYST-31 plan — Thinking is the time after an accepted turn and before the reply audio,
// with its own 10 s cap per wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AWAITING_REPLY_CAP_MS,
  awaitingSinceAfter,
  awaitingSinceAtDeadline,
  orbState,
  type AwaitingContext,
  type OrbInput,
} from "../../src/shared/lib/orb/orbState.ts";

const live: OrbInput = { status: "live", muted: false, interviewerSpeaking: false, candidateSpeaking: false, awaitingReply: false };
const ctx: AwaitingContext = { live: true, muted: false, mode: "auto", pushAccepted: false };

test("a live session that is waiting shows listening, and thinking once a reply is awaited", () => {
  assert.equal(orbState(live), "listening");
  assert.equal(orbState({ ...live, awaitingReply: true }), "thinking");
});

test("speech and mute outrank thinking; idle and consent are off", () => {
  const waiting = { ...live, awaitingReply: true };
  assert.equal(orbState({ ...waiting, interviewerSpeaking: true }), "interviewer");
  assert.equal(orbState({ ...waiting, candidateSpeaking: true }), "you");
  assert.equal(orbState({ ...waiting, muted: true }), "muted");
  assert.equal(orbState({ ...waiting, status: "idle" }), "off");
  assert.equal(orbState({ ...waiting, status: "consent" }), "off");
  assert.equal(orbState({ ...waiting, status: "connecting" }), "connecting");
});

test("a wait starts on a hands-free stop, an accepted push release, a typed line and going live", () => {
  assert.equal(awaitingSinceAfter(null, "candidate-stopped", 5000, ctx), 5000);
  assert.equal(awaitingSinceAfter(null, "push-released", 5000, { ...ctx, mode: "push", pushAccepted: true }), 5000);
  assert.equal(awaitingSinceAfter(null, "typed-line", 5000, ctx), 5000);
  assert.equal(awaitingSinceAfter(null, "went-live", 5000, { ...ctx, live: false }), 5000);
});

test("no wait starts without a requested reply: short tap, push-mode voice stop, muted or ended session", () => {
  const push = { ...ctx, mode: "push" as const };
  assert.equal(awaitingSinceAfter(null, "push-released", 5000, { ...push, pushAccepted: false }), null);
  assert.equal(awaitingSinceAfter(null, "candidate-stopped", 5000, push), null);
  assert.equal(awaitingSinceAfter(7000, "candidate-stopped", 9000, { ...ctx, muted: true }), null);
  assert.equal(awaitingSinceAfter(7000, "candidate-stopped", 9000, { ...ctx, live: false }), null);
  assert.equal(awaitingSinceAfter(null, "typed-line", 5000, { ...ctx, live: false }), null);
});

test("reply audio, new speech, mute, stop and end clear a pending wait", () => {
  for (const e of ["interviewer-started", "candidate-started", "muted", "reply-stopped", "ended"] as const) {
    assert.equal(awaitingSinceAfter(5000, e, 6000, ctx), null, e);
  }
});

test("a new wait gets its own ten seconds and the older timer cannot clear it", () => {
  const first = awaitingSinceAfter(null, "typed-line", 1000, ctx);
  const second = awaitingSinceAfter(first, "typed-line", 8000, ctx);
  assert.equal(second, 8000);
  // The first wait's timer fires at 1000 + 10000 with its own start; the newer wait survives it.
  assert.equal(awaitingSinceAtDeadline(second, 1000), 8000);
  assert.equal(1000 + AWAITING_REPLY_CAP_MS, 11000);
  assert.equal(awaitingSinceAtDeadline(second, 8000), null);
});

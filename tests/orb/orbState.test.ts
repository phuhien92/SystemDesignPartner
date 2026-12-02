// Intent source: SYST-31 plan — Thinking is the time after an accepted turn and before the reply audio,
// with its own 10 s cap per wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  awaitingTimeoutMs,
  awaitingSinceAfter,
  awaitingSinceAtDeadline,
  orbState,
  type AwaitingContext,
  type OrbInput,
} from "../../src/shared/lib/orb/orbState.ts";

const live: OrbInput = { status: "live", muted: false, interviewerSpeaking: false, candidateSpeaking: false, awaitingReply: false };
const ctx: AwaitingContext = { live: true, muted: false, replyStarted: false };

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

test("a wait starts when the provider reports a submitted turn, and when the session goes live", () => {
  assert.equal(awaitingSinceAfter("turn-submitted", 5000, ctx), 5000);
  assert.equal(awaitingSinceAfter("went-live", 5000, { ...ctx, live: false }), 5000);
});

test("no wait starts for a turn reported while muted, not live, or after the reply has started", () => {
  assert.equal(awaitingSinceAfter("turn-submitted", 5000, { ...ctx, muted: true }), null);
  assert.equal(awaitingSinceAfter("turn-submitted", 5000, { ...ctx, live: false }), null);
  assert.equal(awaitingSinceAfter("turn-submitted", 5000, { ...ctx, replyStarted: true }), null);
  assert.equal(awaitingSinceAfter("went-live", 5000, { ...ctx, replyStarted: true }), null);
});

test("reply audio, new speech, mute, stop and end each end the wait through the same transition the hook calls", () => {
  for (const e of ["interviewer-started", "candidate-started", "muted", "reply-stopped", "ended"] as const) {
    assert.equal(awaitingSinceAfter(e, 6000, ctx), null, e);
  }
});

test("the wait's timer runs for what is left of ten seconds, and an older timer cannot clear a newer wait", () => {
  assert.equal(awaitingTimeoutMs(1000, 1000), 10000);
  assert.equal(awaitingTimeoutMs(1000, 4000), 7000);
  assert.equal(awaitingTimeoutMs(1000, 12000), 0);
  const second = awaitingSinceAfter("turn-submitted", 8000, ctx);
  assert.equal(awaitingSinceAtDeadline(second, 1000), 8000);
  assert.equal(awaitingSinceAtDeadline(second, 8000), null);
});

// Intent source: SYST-31 plan — Thinking is the time after the candidate stops and before the reply audio.
import assert from "node:assert/strict";
import { test } from "node:test";
import { awaitingReplyAfter, orbState, type OrbInput } from "../../src/shared/lib/orb/orbState.ts";

const live: OrbInput = { status: "live", muted: false, interviewerSpeaking: false, candidateSpeaking: false, awaitingReply: false };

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

test("awaitingReply starts on candidate stop, push release, typed line and going live", () => {
  for (const e of ["candidate-stopped", "push-released", "typed-line", "went-live"] as const) {
    assert.equal(awaitingReplyAfter(e), true, e);
  }
});

test("awaitingReply clears on interviewer or candidate start, mute, stop, end and timeout", () => {
  for (const e of ["interviewer-started", "candidate-started", "muted", "reply-stopped", "ended", "timeout"] as const) {
    assert.equal(awaitingReplyAfter(e), false, e);
  }
});

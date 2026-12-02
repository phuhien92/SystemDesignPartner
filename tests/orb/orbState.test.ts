// Intent source: SYST-31 plan — Thinking is the time after an accepted turn and before the reply audio,
// with its own 10 s cap per wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  awaitingTimeoutMs,
  waitStep,
  awaitingSinceAtDeadline,
  orbState,
  type AwaitingContext,
  type AwaitingEvent,
  type WaitState,
  type OrbInput,
} from "../../src/shared/lib/orb/orbState.ts";

const live: OrbInput = { status: "live", muted: false, interviewerSpeaking: false, candidateSpeaking: false, awaitingReply: false };
const ctx: AwaitingContext = { live: true, muted: false };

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

// Runs provider-ordered events through the same transition the hook calls, returning the wait start.
function run(events: [AwaitingEvent, number][], c: AwaitingContext = ctx): WaitState {
  let state: WaitState = { since: null, replyStarted: false };
  for (const [event, at] of events) state = waitStep(state, event, at, c);
  return state;
}

test("a submitted turn starts a wait that the first reply audio ends", () => {
  assert.equal(run([["turn-began", 100], ["turn-submitted", 5000]]).since, 5000);
  assert.equal(run([["turn-began", 100], ["turn-submitted", 5000], ["reply-started", 6000]]).since, null);
});

test("a typed line while waiting starts its own wait", () => {
  const s = run([["turn-began", 1], ["turn-submitted", 1000], ["turn-began", 8000], ["turn-submitted", 8000]]);
  assert.equal(s.since, 8000);
});

test("the end of a turn reported after its reply began starts no wait, even once playback has ended", () => {
  // Gemini can parse reply audio before the activity end in one message.
  assert.equal(run([["turn-began", 1], ["reply-started", 2000], ["turn-submitted", 2000]]).since, null);
  assert.equal(run([["turn-began", 1], ["reply-started", 2000], ["turn-submitted", 30000]]).since, null);
});

test("the opening starts a wait on going live unless its reply has already begun", () => {
  assert.equal(run([["went-live", 500]], { ...ctx, live: false }).since, 500);
  assert.equal(run([["reply-started", 400], ["went-live", 500]]).since, null);
});

test("a turn reported while muted or not live starts no wait", () => {
  assert.equal(run([["turn-submitted", 5000]], { ...ctx, muted: true }).since, null);
  assert.equal(run([["turn-submitted", 5000]], { ...ctx, live: false }).since, null);
});

test("mute, Stop reply and the end of the session each end a pending wait", () => {
  for (const e of ["muted", "reply-stopped", "ended"] as const) {
    assert.equal(run([["turn-submitted", 1000], [e, 2000]]).since, null, e);
  }
});

test("the wait's timer runs for what is left of ten seconds, and an older timer cannot clear a newer wait", () => {
  assert.equal(awaitingTimeoutMs(1000, 1000), 10000);
  assert.equal(awaitingTimeoutMs(1000, 4000), 7000);
  assert.equal(awaitingTimeoutMs(1000, 12000), 0);
  assert.equal(awaitingSinceAtDeadline(8000, 1000), 8000);
  assert.equal(awaitingSinceAtDeadline(8000, 8000), null);
});

test("a new turn after a reply began starts a fresh wait", () => {
  const s = run([["turn-began", 1], ["reply-started", 2000], ["turn-began", 9000], ["turn-submitted", 9000]]);
  assert.equal(s.since, 9000);
});

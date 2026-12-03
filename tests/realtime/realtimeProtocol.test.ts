// Intent sources: SYST-5 live spoken practice (interrupt by speaking or Stop reply, mute,
// press-to-talk, typing during the session, pause-tolerant turn detection, session limits)
// and the review of the first build (one opening per session, no late text after an interruption).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildResumeMessages,
  buildSessionUpdate,
  buildTurnModeUpdate,
  estimateAudioCostUsd,
  handleServerEvent,
  initialLiveState,
  lifetimeAction,
  recordTurn,
  parseServerEvent,
  releasePushToTalk,
  shouldSendAudio,
  stopReply,
  typedMessage,
  type LiveState,
} from "../../src/shared/lib/realtime/realtimeProtocol.ts";

const speaking: LiveState = {
  ...initialLiveState("auto"),
  openingSent: true,
  responseActive: true,
  playing: true,
  audioSeenInResponse: true,
  captionItemId: "item_7",
};

test("only the first session.updated asks for the opening; a mode switch's update does not", () => {
  const first = handleServerEvent(initialLiveState("auto"), { type: "session_updated" });
  assert.deepEqual(first.effects, [{ kind: "sendOpening" }]);
  const again = handleServerEvent(first.state, { type: "session_updated" });
  assert.deepEqual(again.effects, []);
});

test("candidate speech silences playback and marks the caption as cut off", () => {
  const step = handleServerEvent(speaking, { type: "speech_started" });
  assert.deepEqual(step.effects, [{ kind: "stopPlayback" }, { kind: "markInterrupted", itemId: "item_7" }]);
  assert.deepEqual(step.send, []);
  assert.equal(step.state.responseActive, false);
});

test("text that arrives after an interruption is dropped", () => {
  const cut = handleServerEvent(speaking, { type: "speech_started" }).state;
  const late = handleServerEvent(cut, { type: "assistant_text_delta", itemId: "item_7", text: "more" });
  assert.deepEqual(late.effects, []);
  const done = handleServerEvent(cut, { type: "assistant_text_done", itemId: "item_7", text: "full" });
  assert.deepEqual(done.effects, []);
  const next = handleServerEvent(cut, { type: "assistant_text_delta", itemId: "item_8", text: "Hi" });
  assert.equal(next.effects.length, 1);
});

test("an interruption after the transcript finished, while audio still plays, marks the reply as cut off", () => {
  const done = handleServerEvent(speaking, { type: "assistant_text_done", itemId: "item_7", text: "Full reply" });
  assert.equal(done.state.captionItemId, "item_7");
  const cut = handleServerEvent(done.state, { type: "speech_started" });
  assert.ok(cut.effects.some((e) => e.kind === "markInterrupted" && e.itemId === "item_7"));
});

test("a reply whose audio finished playing is not marked cut off by a later interruption", () => {
  const done = handleServerEvent(speaking, { type: "assistant_text_done", itemId: "item_7", text: "Full reply" }).state;
  const finished = handleServerEvent({ ...done, responseActive: false }, { type: "output_stopped" }).state;
  const later = handleServerEvent(finished, { type: "speech_started" });
  assert.deepEqual(later.effects, []);
});

test("speech while in press-to-talk mode does not interrupt", () => {
  const step = handleServerEvent({ ...speaking, mode: "push" }, { type: "speech_started" });
  assert.deepEqual(step.effects, []);
});

test("Stop reply cancels the response and flushes queued audio", () => {
  const step = stopReply(speaking);
  assert.deepEqual(step.send, [{ type: "response.cancel" }, { type: "output_audio_buffer.clear" }]);
  assert.ok(step.effects.some((e) => e.kind === "stopPlayback"));
  assert.equal(step.state.responseActive, false);
  assert.equal(step.state.playing, false);
});

test("Stop reply after the response finished still flushes audio that is playing", () => {
  const step = stopReply({ ...speaking, responseActive: false });
  assert.deepEqual(step.send, [{ type: "output_audio_buffer.clear" }]);
});

test("Stop reply with nothing playing sends nothing", () => {
  const step = stopReply(initialLiveState("auto"));
  assert.deepEqual(step.send, []);
  assert.deepEqual(step.effects, []);
});

test("first audible output of each response reports once", () => {
  let state = handleServerEvent(initialLiveState("auto"), { type: "response_created" }).state;
  const first = handleServerEvent(state, { type: "output_started" });
  assert.deepEqual(first.effects.map((e) => e.kind), ["firstAudio", "playbackStarted"]);
  const second = handleServerEvent(first.state, { type: "output_started" });
  assert.deepEqual(second.effects.map((e) => e.kind), ["playbackStarted"]);
  state = handleServerEvent(second.state, { type: "response_created" }).state;
  const third = handleServerEvent(state, { type: "output_started" });
  assert.deepEqual(third.effects.map((e) => e.kind), ["firstAudio", "playbackStarted"]);
});

test("a typed message interrupts, then asks for a spoken reply", () => {
  const step = typedMessage(speaking, "What about caching?");
  assert.deepEqual(step.send, [
    { type: "response.cancel" },
    { type: "output_audio_buffer.clear" },
    {
      type: "conversation.item.create",
      item: { type: "message", role: "user", content: [{ type: "input_text", text: "What about caching?" }] },
    },
    { type: "response.create" },
  ]);
});

test("a typed message with nothing playing does not cancel anything", () => {
  const step = typedMessage(initialLiveState("auto"), "Hello");
  assert.deepEqual(step.send.map((m) => m.type), ["conversation.item.create", "response.create"]);
});

test("press-to-talk release: a tap clears the buffer, a hold commits and asks for a reply", () => {
  const push = initialLiveState("push");
  assert.deepEqual(releasePushToTalk(push, 100), [{ type: "input_audio_buffer.clear" }]);
  assert.deepEqual(releasePushToTalk(push, 1200), [{ type: "input_audio_buffer.commit" }, { type: "response.create" }]);
  assert.deepEqual(releasePushToTalk(initialLiveState("auto"), 1200), []);
});

test("microphone audio flows only when not muted and hands-free or the talk key is held", () => {
  const auto = initialLiveState("auto");
  assert.equal(shouldSendAudio(auto, false), true);
  assert.equal(shouldSendAudio({ ...auto, muted: true }, false), false);
  const push = initialLiveState("push");
  assert.equal(shouldSendAudio(push, false), false);
  assert.equal(shouldSendAudio(push, true), true);
  assert.equal(shouldSendAudio({ ...push, muted: true }, true), false);
});

test("hands-free uses low-eagerness semantic VAD; press-to-talk turns detection off", () => {
  const auto = buildSessionUpdate("be an interviewer", "auto") as { session: { audio: { input: { turn_detection: unknown } } } };
  assert.deepEqual(auto.session.audio.input.turn_detection, {
    type: "semantic_vad",
    eagerness: "low",
    create_response: true,
    interrupt_response: true,
  });
  const push = buildTurnModeUpdate("push") as { session: { audio: { input: { turn_detection: unknown } } } };
  assert.equal(push.session.audio.input.turn_detection, null);
});

test("service events parse; malformed input is ignored", () => {
  assert.equal(parseServerEvent("not json"), null);
  assert.deepEqual(parseServerEvent('{"type":"error","error":{"message":"bad"}}'), { type: "error", message: "bad" });
  assert.deepEqual(parseServerEvent('{"type":"output_audio_buffer.cleared"}'), { type: "output_stopped" });
  assert.deepEqual(
    parseServerEvent('{"type":"response.output_audio_transcript.delta","item_id":"a","delta":"Hi"}'),
    { type: "assistant_text_delta", itemId: "a", text: "Hi" },
  );
});

test("a session warns at 25 minutes, ends at 30 minutes or after 5 idle minutes", () => {
  assert.equal(lifetimeAction(1000, 1000), "none");
  const minute = 60_000;
  assert.equal(lifetimeAction(24 * minute, 0), "none");
  assert.equal(lifetimeAction(25 * minute, 0), "warn");
  assert.equal(lifetimeAction(29 * minute, 0), "warn");
  assert.equal(lifetimeAction(30 * minute, 0), "end-cap");
  assert.equal(lifetimeAction(minute, 4 * minute), "none");
  assert.equal(lifetimeAction(minute, 5 * minute), "end-idle");
});

test("audio cost estimate: one minute each way is 3 cents", () => {
  assert.equal(Math.round(estimateAudioCostUsd(60_000, 60_000) * 1000) / 1000, 0.03);
});

// Review of the real session: the candidate transcript completed after the reply began in 19 of 28 turns.
test("a committed candidate turn gets an empty caption slot that the later transcript fills", () => {
  const committed = parseServerEvent(JSON.stringify({ type: "input_audio_buffer.committed", item_id: "item_u1", previous_item_id: "item_a0" }));
  assert.deepEqual(committed, { type: "user_committed", itemId: "item_u1" });
  const slot = handleServerEvent(initialLiveState("auto"), committed!);
  assert.deepEqual(slot.effects, [{ kind: "caption", role: "user", itemId: "item_u1", text: "", final: false }]);
  const filled = handleServerEvent(slot.state, { type: "user_transcript", itemId: "item_u1", text: "Let us assume 100 million links" });
  assert.deepEqual(filled.effects, [{ kind: "caption", role: "user", itemId: "item_u1", text: "Let us assume 100 million links", final: true }]);
});

// SYST-60 part 6: a replacement connection carries the conversation so far.
test("resume messages replay each non-empty turn in order as typed items, then ask to continue", () => {
  assert.deepEqual(
    buildResumeMessages(
      [
        { role: "assistant", text: "What is the scale?" },
        { role: "user", text: "   " },
        { role: "user", text: "100 million links" },
      ],
      "Carry on.",
    ),
    [
      { type: "conversation.item.create", item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "What is the scale?" }] } },
      { type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: "100 million links" }] } },
      { type: "response.create", response: { instructions: "Carry on." } },
    ],
  );
});

test("recordTurn extends a turn with deltas and replaces it with a final text", () => {
  const caption = (text: string, final: boolean) => ({ kind: "caption" as const, role: "assistant" as const, itemId: "a", text, final });
  let turns = recordTurn([], caption("Hel", false));
  turns = recordTurn(turns, caption("lo", false));
  assert.equal(turns[0].text, "Hello");
  turns = recordTurn(turns, caption("Hello there", true));
  assert.deepEqual(turns, [{ itemId: "a", role: "assistant", text: "Hello there" }]);
});

// Intent sources: SYST-5 live spoken practice (interrupt by speaking or Stop reply, mute,
// press-to-talk, typing during the session, pause-tolerant turn detection).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PcmBatcher,
  PlaybackTimeline,
  base64ToFloat32,
  buildSessionUpdate,
  float32ToPcm16Base64,
  handleServerEvent,
  initialLiveState,
  parseServerEvent,
  releasePushToTalk,
  shouldSendAudio,
  stopReply,
  typedMessage,
  type LiveState,
} from "../../src/shared/lib/realtime/realtimeProtocol.ts";

const speaking: LiveState = { ...initialLiveState("auto"), responseActive: true, audioSeenInResponse: true, assistantItemId: "item_7" };

test("candidate speech silences playback and tells the service how much was heard", () => {
  const step = handleServerEvent(speaking, { type: "speech_started" }, 1234);
  assert.deepEqual(step.effects, [{ kind: "stopPlayback" }]);
  assert.deepEqual(step.send, [
    { type: "conversation.item.truncate", item_id: "item_7", content_index: 0, audio_end_ms: 1234 },
  ]);
  assert.equal(step.state.assistantItemId, null);
});

test("speech while in press-to-talk mode does not interrupt", () => {
  const step = handleServerEvent({ ...speaking, mode: "push" }, { type: "speech_started" }, 500);
  assert.deepEqual(step.effects, []);
  assert.deepEqual(step.send, []);
});

test("Stop reply cancels the response, truncates, and silences playback", () => {
  const step = stopReply(speaking, 800);
  assert.deepEqual(step.send, [
    { type: "response.cancel" },
    { type: "conversation.item.truncate", item_id: "item_7", content_index: 0, audio_end_ms: 800 },
  ]);
  assert.deepEqual(step.effects, [{ kind: "stopPlayback" }]);
  assert.equal(step.state.responseActive, false);
});

test("Stop reply with nothing playing sends nothing", () => {
  const step = stopReply(initialLiveState("auto"), 0);
  assert.deepEqual(step.send, []);
  assert.deepEqual(step.effects, []);
});

test("first audible chunk of each response reports once", () => {
  let state = handleServerEvent(initialLiveState("auto"), { type: "response_created" }, 0).state;
  const first = handleServerEvent(state, { type: "audio_delta", itemId: "a", base64: "AAA=" }, 0);
  assert.deepEqual(first.effects.map((e) => e.kind), ["firstAudio", "playAudio"]);
  const second = handleServerEvent(first.state, { type: "audio_delta", itemId: "a", base64: "AAA=" }, 0);
  assert.deepEqual(second.effects.map((e) => e.kind), ["playAudio"]);
  state = handleServerEvent(second.state, { type: "response_created" }, 0).state;
  const next = handleServerEvent(state, { type: "audio_delta", itemId: "b", base64: "AAA=" }, 0);
  assert.deepEqual(next.effects.map((e) => e.kind), ["firstAudio", "playAudio"]);
});

test("muted audio never leaves; press-to-talk sends only while held", () => {
  const auto = initialLiveState("auto");
  assert.equal(shouldSendAudio(auto, false), true);
  assert.equal(shouldSendAudio({ ...auto, muted: true }, false), false);
  const push = initialLiveState("push");
  assert.equal(shouldSendAudio(push, false), false);
  assert.equal(shouldSendAudio(push, true), true);
  assert.equal(shouldSendAudio({ ...push, muted: true }, true), false);
});

test("releasing press-to-talk commits the turn and asks for a reply; auto mode does nothing", () => {
  assert.deepEqual(releasePushToTalk(initialLiveState("push")), [
    { type: "input_audio_buffer.commit" },
    { type: "response.create" },
  ]);
  assert.deepEqual(releasePushToTalk(initialLiveState("auto")), []);
});

test("typing during a reply interrupts it, then sends the text and requests speech", () => {
  const step = typedMessage(speaking, "What about caching?", 300);
  assert.deepEqual(step.send, [
    { type: "response.cancel" },
    { type: "conversation.item.truncate", item_id: "item_7", content_index: 0, audio_end_ms: 300 },
    {
      type: "conversation.item.create",
      item: { type: "message", role: "user", content: [{ type: "input_text", text: "What about caching?" }] },
    },
    { type: "response.create" },
  ]);
});

test("service events parse from the documented wire shapes", () => {
  assert.deepEqual(parseServerEvent('{"type":"response.output_audio.delta","item_id":"i1","delta":"AAA="}'), {
    type: "audio_delta",
    itemId: "i1",
    base64: "AAA=",
  });
  assert.deepEqual(
    parseServerEvent('{"type":"conversation.item.input_audio_transcription.completed","item_id":"u1","transcript":"hello"}'),
    { type: "user_transcript", itemId: "u1", text: "hello" },
  );
  assert.deepEqual(parseServerEvent('{"type":"error","error":{"message":"Invalid API key"}}'), {
    type: "error",
    message: "Invalid API key",
  });
  assert.equal(parseServerEvent('{"type":"rate_limits.updated"}'), null);
  assert.equal(parseServerEvent("not json"), null);
});

test("hands-free sessions wait through pauses; press-to-talk turns detection off", () => {
  const auto = buildSessionUpdate("be brief", "auto") as any;
  assert.equal(auto.session.audio.input.turn_detection.type, "semantic_vad");
  assert.equal(auto.session.audio.input.turn_detection.eagerness, "low");
  assert.equal(auto.session.audio.input.turn_detection.interrupt_response, true);
  assert.equal(auto.session.audio.input.format.rate, 24000);
  const push = buildSessionUpdate("be brief", "push") as any;
  assert.equal(push.session.audio.input.turn_detection, null);
});

test("playback timeline reports what the candidate actually heard", () => {
  const timeline = new PlaybackTimeline();
  assert.equal(timeline.playedMs(5), 0);
  const first = timeline.schedule(10, 1);
  assert.equal(first, 10.02);
  assert.equal(timeline.schedule(10, 1), 11.02);
  assert.equal(timeline.playedMs(10.52), 500);
  assert.equal(timeline.playedMs(99), 2000);
  timeline.reset();
  assert.equal(timeline.playedMs(99), 0);
});

test("PCM16 base64 round-trips within one quantization step", () => {
  const samples = Float32Array.from([0, 0.5, -0.5, 1, -1, 0.123]);
  const back = base64ToFloat32(float32ToPcm16Base64(samples));
  assert.equal(back.length, samples.length);
  samples.forEach((s, i) => assert.ok(Math.abs(back[i] - s) <= 1 / 32768 + 1e-6, `sample ${i}`));
  // 0.5 as little-endian int16 is 0x3FFF
  assert.equal(float32ToPcm16Base64(Float32Array.from([0.5])), Buffer.from([0xff, 0x3f]).toString("base64"));
});

test("microphone batcher emits 100 ms chunks and keeps the remainder", () => {
  const batcher = new PcmBatcher(2400);
  assert.equal(batcher.push(new Float32Array(2000)).length, 0);
  const chunks = batcher.push(new Float32Array(2900));
  assert.deepEqual(chunks.map((c) => c.length), [2400, 2400]);
  assert.equal(batcher.push(new Float32Array(100)).length, 0);
});

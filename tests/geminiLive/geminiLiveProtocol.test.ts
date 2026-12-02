// Intent source: the SYST-20 sketch for Gemini 3.8 Live — both-side transcripts, interruption flush,
// context compression plus session resumption, Stop reply.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSetup,
  floatToPcm16Base64,
  handleGeminiEvent,
  initialGeminiState,
  parseServerMessage,
  pcm16Base64ToFloat,
  stopReply,
  type GeminiEffect,
  type GeminiEvent,
  type GeminiState,
} from "../../src/shared/lib/geminiLive/geminiLiveProtocol.ts";

function run(events: GeminiEvent[], from: GeminiState = initialGeminiState()) {
  let state = from;
  const effects: GeminiEffect[] = [];
  for (const event of events) {
    const step = handleGeminiEvent(state, event);
    state = step.state;
    effects.push(...step.effects);
  }
  return { state, effects };
}

const captions = (effects: GeminiEffect[]) =>
  effects.filter((e): e is Extract<GeminiEffect, { kind: "caption" }> => e.kind === "caption");

test("setup asks for audio, both transcripts, compression and resumption with the saved handle", () => {
  const setup = (buildSetup("be an interviewer", "h-1") as { setup: Record<string, any> }).setup;
  assert.equal(setup.model, "models/gemini-3.8-live");
  assert.deepEqual(setup.generationConfig.responseModalities, ["AUDIO"]);
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.outputAudioTranscription, {});
  assert.ok(setup.contextWindowCompression.slidingWindow.targetTokens < setup.contextWindowCompression.triggerTokens);
  assert.deepEqual(setup.sessionResumption, { handle: "h-1" });
  assert.deepEqual((buildSetup("x", null) as any).setup.sessionResumption, {});
});

test("a service message with words, audio and a turn end is read in the order it means", () => {
  const events = parseServerMessage(
    JSON.stringify({
      serverContent: {
        inputTranscription: { text: "hello" },
        modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAAA" } }] },
        outputTranscription: { text: "Hi" },
        turnComplete: true,
      },
      sessionResumptionUpdate: { newHandle: "h-2", resumable: true },
      goAway: { timeLeft: "12.5s" },
    }),
  );
  assert.deepEqual(
    events.map((e) => e.type),
    ["input_text", "audio", "output_text", "turn_complete", "resumption", "go_away"],
  );
  assert.deepEqual(events[5], { type: "go_away", timeLeftMs: 12500 });
  assert.deepEqual(parseServerMessage("not json"), []);
  assert.deepEqual(
    parseServerMessage(JSON.stringify({ sessionResumptionUpdate: { newHandle: "x", resumable: false } })),
    [],
  );
});

test("both sides get captions: streamed words then one final caption per turn with the full text", () => {
  const { effects } = run([
    { type: "input_text", text: "Design a " },
    { type: "input_text", text: "chat app" },
    { type: "audio", data: "AAAA" },
    { type: "output_text", text: "Sure. " },
    { type: "output_text", text: "Who uses it?" },
    { type: "turn_complete" },
  ]);
  const finals = captions(effects).filter((c) => c.final);
  assert.deepEqual(
    finals.map((c) => [c.role, c.text]),
    [
      ["user", "Design a chat app"],
      ["assistant", "Sure. Who uses it?"],
    ],
  );
  const streamed = captions(effects).filter((c) => !c.final && c.role === "user");
  assert.deepEqual(
    streamed.map((c) => c.text),
    ["Design a ", "chat app"],
  );
  assert.notEqual(finals[0].itemId, finals[1].itemId);
});

test("interruption flushes queued audio and marks the cut-off caption; the next reply is a new caption", () => {
  const { state, effects } = run([
    { type: "output_text", text: "First, let me explain" },
    { type: "interrupted" },
    { type: "input_text", text: "wait" },
    { type: "output_text", text: "Go on." },
  ]);
  assert.ok(effects.some((e) => e.kind === "flushAudio"));
  const cut = effects.find((e) => e.kind === "markInterrupted") as Extract<GeminiEffect, { kind: "markInterrupted" }>;
  assert.equal(cut.itemId, "assistant-1");
  const reply = captions(effects)
    .filter((c) => c.role === "assistant")
    .pop()!;
  assert.notEqual(reply.itemId, cut.itemId);
  assert.equal(state.assistantText, "Go on.");
});

test("Stop reply drops the rest of the turn's audio until the service ends the turn", () => {
  const { state } = run([
    { type: "output_text", text: "Long answer" },
    { type: "audio", data: "AAAA" },
  ]);
  const stopped = stopReply(state);
  assert.ok(stopped.effects.some((e) => e.kind === "flushAudio"));
  const late = run(
    [
      { type: "audio", data: "BBBB" },
      { type: "output_text", text: " more" },
    ],
    stopped.state,
  );
  assert.deepEqual(late.effects, []);
  const next = run([{ type: "turn_complete" }, { type: "audio", data: "CCCC" }], late.state);
  assert.ok(next.effects.some((e) => e.kind === "playAudio"));
});

test("the opening is sent once, and the newest resumable handle is kept for reconnecting", () => {
  const { state, effects } = run([
    { type: "setup_complete" },
    { type: "resumption", handle: "a" },
    { type: "setup_complete" },
    { type: "resumption", handle: "b" },
  ]);
  assert.equal(effects.filter((e) => e.kind === "sendOpening").length, 1);
  assert.equal(state.resumeHandle, "b");
});

test("audio converts to 16-bit PCM and back within quantization error, clamping loud samples", () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2]);
  const back = pcm16Base64ToFloat(floatToPcm16Base64(samples));
  const expected = [0, 0.5, -0.5, 1, -1, 1];
  expected.forEach((value, i) => assert.ok(Math.abs(back[i] - value) < 1e-3, `sample ${i}: ${back[i]}`));
});

// Intent source: SYST-31 plan — the orb shows Thinking from the moment a turn is sent (or the session opens)
// until its reply audio starts, for at most 10 seconds, and startles when the candidate cuts the interviewer off.
// The real useLiveInterview hook and the real OpenAI and Gemini session adapters run here against fake
// transports and a fake clock, so the places where each adapter reports these moments are covered.
import { afterEach, describe, expect, test } from "vitest";
import { geminiAudio, goLive, startHarness, type Harness } from "./harness";

type Provider = "openai" | "gemini";

let h: Harness | null = null;
afterEach(async () => {
  await h?.teardown();
  h = null;
});

// What each service sends for the same moments of a conversation.
function script(provider: Provider, harness: Harness) {
  if (provider === "openai") {
    return {
      replyAudio: async () => {
        await harness.serverOpenai({ type: "response.created" });
        await harness.serverOpenai({ type: "output_audio_buffer.started" });
      },
      staleReplyAudio: () => harness.serverOpenai({ type: "output_audio_buffer.started" }),
      candidateStarts: () => harness.serverOpenai({ type: "input_audio_buffer.speech_started" }),
      candidateStops: () => harness.serverOpenai({ type: "input_audio_buffer.speech_stopped" }),
      replyEnds: () => harness.serverOpenai({ type: "output_audio_buffer.stopped" }),
    };
  }
  return {
    replyAudio: () => harness.serverGemini(geminiAudio),
    staleReplyAudio: () => harness.serverGemini(geminiAudio),
    candidateStarts: async () => {
      await harness.serverGemini({ voiceActivity: { type: "ACTIVITY_START" } });
    },
    candidateStops: () => harness.serverGemini({ voiceActivity: { type: "ACTIVITY_END" } }),
    replyEnds: async () => {
      await harness.endPlayback();
      await harness.serverGemini({ serverContent: { turnComplete: true } });
    },
  };
}

const waiting = () => (h as Harness).hook().live.awaitingReplySince;

describe.each<Provider>(["openai", "gemini"])("orb timing through the %s adapter", (provider) => {
  async function open() {
    h = await startHarness(provider);
    await goLive(h, provider);
    await h.step();
    return { h, say: script(provider, h) };
  }

  test("the orb thinks from the opening until the interviewer's first audio starts", async () => {
    const { h, say } = await open();
    expect(h.hook().live.status).toBe("live");
    expect(h.orb()).toBe("thinking");
    await say.replyAudio();
    expect(h.orb()).toBe("interviewer");
    expect(waiting()).toBeNull();
    await say.replyEnds();
    expect(h.orb()).toBe("listening");
  });

  test("a spoken turn shows you, then thinking when the end of the turn is reported, then the interviewer", async () => {
    const { h, say } = await open();
    await say.replyAudio();
    await say.replyEnds();
    await say.candidateStarts();
    expect(h.orb()).toBe("you");
    expect(waiting()).toBeNull();
    await h.advance(4000);
    const endedAt = Date.now();
    await say.candidateStops();
    expect(h.orb()).toBe("thinking");
    expect(waiting()).toBe(endedAt);
    await say.replyAudio();
    expect(h.orb()).toBe("interviewer");
  });

  test("thinking gives up after ten seconds without reply audio, and the next turn waits its own ten seconds", async () => {
    const { h, say } = await open();
    await say.replyAudio();
    await say.replyEnds();
    await say.candidateStarts();
    await say.candidateStops();
    await h.advance(9999);
    expect(h.orb()).toBe("thinking");
    await h.advance(1);
    expect(h.orb()).toBe("listening");

    await h.step(() => h.hook().sendText("one more thing"));
    const typedAt = Date.now();
    expect(waiting()).toBe(typedAt);
    await h.advance(9999);
    expect(h.orb()).toBe("thinking");
    await h.advance(1);
    expect(h.orb()).toBe("listening");
  });

  test("a typed line waits for its reply while the interviewer is still speaking, and stale audio does not end it", async () => {
    const { h, say } = await open();
    await say.replyAudio();
    await h.step(() => h.hook().sendText("a typed question"));
    expect(waiting()).toBe(Date.now());
    await say.staleReplyAudio();
    expect(waiting()).not.toBeNull();
  });

  test("speaking over the interviewer's audio enlarges the eyes once and ignores the audio that was already on its way", async () => {
    const { h, say } = await open();
    await say.replyAudio();
    expect(h.cutInAt()).toBe(0);
    await h.advance(2500);
    if (provider === "openai") {
      await say.candidateStarts();
    } else {
      await h.serverGemini({ voiceActivity: { type: "ACTIVITY_START" } });
      await h.serverGemini({ serverContent: { interrupted: true } });
    }
    expect(h.cutInAt()).toBe(Date.now());
    await say.candidateStops();
    expect(waiting()).toBe(Date.now());
    // Gemini's interruption notice already ends the old audio; OpenAI's cut-off audio can still start
    // before the next response is created.
    if (provider === "openai") {
      await say.staleReplyAudio();
      expect(waiting()).toBe(Date.now());
    }
  });

  test("a reply that ends in silence, with no cut-in, never moves the startle", async () => {
    const { h, say } = await open();
    await say.replyAudio();
    await say.replyEnds();
    expect(h.cutInAt()).toBe(0);
  });

  test("muting ends a pending wait and the orb shows muted", async () => {
    const { h, say } = await open();
    await say.replyAudio();
    await say.replyEnds();
    await say.candidateStarts();
    await say.candidateStops();
    expect(waiting()).not.toBeNull();
    await h.step(() => h.hook().toggleMute());
    expect(waiting()).toBeNull();
    expect(h.orb()).toBe("muted");
  });

  test("ending the session clears the wait", async () => {
    const { h } = await open();
    expect(waiting()).not.toBeNull();
    await h.step(() => h.hook().end());
    expect(h.hook().live.status).toBe("idle");
    expect(waiting()).toBeNull();
  });
});

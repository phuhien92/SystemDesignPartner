// Intent source: SYST-60 part 6 — OpenAI Speak gives up starting after 20 s with a plain message, and after a
// drop reconnects once, after a short wait, carrying the captions so far in its instructions. The captain's
// care condition is that each reconnect is a new paid session, so there is never more than one.
// The real hook and the real OpenAI adapter run against fake transports and a fake clock.
import { afterEach, describe, expect, test } from "vitest";
import { LIVE_OPENING_INSTRUCTION, LIVE_RESUME_INSTRUCTION } from "../../../src/features/chatbot/api/buildLiveInterviewerPrompt";
import { goLive, startHarness, type Harness } from "./harness";

let h: Harness | null = null;
afterEach(async () => {
  await h?.teardown();
  h = null;
});

const DELAY = 2000;
const responseCreates = (sent: Record<string, unknown>[]) => sent.filter((m) => m.type === "response.create");

async function startConnecting() {
  h = await startHarness("openai");
  await h.step(() => h!.hook().requestStart());
  await h.step(() => h!.hook().confirmStart());
  return h;
}

describe("start limit", () => {
  test("a connection silent for 20 s ends the session with a plain message and never reconnects", async () => {
    const harness = await startConnecting();
    await harness.advance(19_999);
    expect(harness.hook().live.status).toBe("connecting");
    await harness.advance(1);
    expect(harness.hook().live.status).toBe("idle");
    expect(harness.hook().live.error).toBe("The live connection did not start within 20 seconds. Check your connection and try again.");
    expect(harness.net.channels[0].readyState).toBe("closed");
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(1);
  });

  test("an offer answer arriving after the start was given up is ignored", async () => {
    const harness = await startHarness("openai");
    let answer: () => void = () => {};
    harness.net.signal = () => new Promise((resolve) => (answer = () => resolve({ ok: true, sdp: "late" })));
    await harness.step(() => harness.hook().requestStart());
    await harness.step(() => harness.hook().confirmStart());
    await harness.advance(20_000);
    answer();
    await harness.step();
    expect(harness.net.channels).toHaveLength(1);
    expect(harness.net.channels[0].readyState).toBe("closed");
  });

  test("a refused offer, such as a rejected key, ends at once and never reconnects", async () => {
    const harness = await startHarness("openai");
    harness.net.signal = async () => ({ ok: false, error: "Incorrect API key" });
    await harness.step(() => harness.hook().requestStart());
    await harness.step(() => harness.hook().confirmStart());
    await harness.advance(10 * 60_000);
    expect(harness.hook().live.error).toBe("Incorrect API key");
    expect(harness.net.channels).toHaveLength(1);
  });
});

describe("a connection that drops", () => {
  async function talk() {
    h = await startHarness("openai");
    await goLive(h, "openai");
    await h.serverOpenai({ type: "response.output_audio_transcript.done", item_id: "a1", transcript: "Design a URL shortener." });
    await h.step(() => h!.hook().sendText("How many links a day?"));
    return h;
  }
  const drop = async (harness: Harness) => {
    harness.net.channel!.onclose?.();
    await harness.step();
  };

  test("is replaced once after a short wait, with the captions so far in its instructions and a notice that clears", async () => {
    const harness = await talk();
    await drop(harness);
    expect(harness.hook().live.notice).toBe("Reconnecting the live connection…");
    await harness.advance(DELAY - 1);
    expect(harness.net.channels).toHaveLength(1);
    await harness.advance(1);
    expect(harness.net.channels).toHaveLength(2);

    harness.net.channels[1].onopen?.();
    const update = harness.net.channels[1].sent[0] as { session: { instructions: string } };
    expect(update.session.instructions).toContain("Interviewer: Design a URL shortener.\nCandidate: How many links a day?");

    await harness.serverOpenai({ type: "session.updated" });
    expect(harness.net.channels[1].sent.filter((m) => m.type === "conversation.item.create")).toEqual([]);
    // The request's own instructions may stand in for the session's, so they must hold the role, the
    // question and the conversation as well as the guidance to carry on.
    const [resume] = responseCreates(harness.net.channels[1].sent) as { response: { instructions: string } }[];
    expect(responseCreates(harness.net.channels[1].sent)).toHaveLength(1);
    expect(resume.response.instructions).toContain("interviewer");
    expect(resume.response.instructions).toContain("question");
    expect(resume.response.instructions).toContain("Interviewer: Design a URL shortener.\nCandidate: How many links a day?");
    expect(resume.response.instructions.endsWith(LIVE_RESUME_INSTRUCTION)).toBe(true);
    expect(harness.hook().live.notice).toBe("");
    expect(harness.hook().live.captions.map((c) => c.text)).toEqual(["Design a URL shortener.", "How many links a day?"]);
  });

  test("a reply cut off by the drop is marked interrupted in the captions and the saved transcript", async () => {
    const harness = await talk();
    await harness.serverOpenai({ type: "response.created" });
    await harness.serverOpenai({ type: "response.output_audio_transcript.delta", item_id: "a2", delta: "And what if" });
    await drop(harness);
    const cut = harness.hook().live.captions.find((c) => c.text === "And what if")!;
    expect(cut.interrupted).toBe(true);
    expect(cut.final).toBe(true);
    expect(harness.hook().collectCaptions().find((c) => c.text === "And what if")?.interrupted).toBe(true);
  });

  test("a connection reported disconnected is replaced only if it has not recovered within the grace period", async () => {
    const harness = await talk();
    const peer = harness.net.peers[0];
    peer.connectionState = "disconnected";
    (peer.onconnectionstatechange as () => void)();
    await harness.advance(2000);
    peer.connectionState = "connected";
    (peer.onconnectionstatechange as () => void)();
    await harness.advance(60_000);
    expect(harness.net.channels).toHaveLength(1);

    peer.connectionState = "disconnected";
    (peer.onconnectionstatechange as () => void)();
    await harness.advance(3000 + DELAY);
    expect(harness.net.channels).toHaveLength(2);
  });

  test("a minute of sleep with the line dropping meanwhile gives one reconnect on wake", async () => {
    const harness = await talk();
    await harness.advance(60_000);
    await drop(harness);
    await harness.advance(DELAY);
    expect(harness.net.channels).toHaveLength(2);
    await harness.serverOpenai({ type: "session.updated" });
    expect(harness.hook().live.status).toBe("live");
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(2);
  });

  test("a second drop ends the session with the error and opens no third connection", async () => {
    const harness = await talk();
    await drop(harness);
    await harness.advance(DELAY);
    await harness.serverOpenai({ type: "session.updated" });
    await drop(harness);
    expect(harness.hook().live.status).toBe("idle");
    expect(harness.hook().live.error).toBe("The live connection closed.");
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(2);
  });

  test("a replacement that never starts ends the session after 20 s and opens no third connection", async () => {
    const harness = await talk();
    await drop(harness);
    await harness.advance(DELAY + 20_000);
    expect(harness.hook().live.status).toBe("idle");
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(2);
  });

  test("End pressed during the wait opens no new connection", async () => {
    const harness = await talk();
    await drop(harness);
    await harness.step(() => harness.hook().end());
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(1);
    expect(harness.hook().live.status).toBe("idle");
  });

  test("End pressed while the replacement connects closes it", async () => {
    const harness = await talk();
    await drop(harness);
    await harness.advance(DELAY);
    await harness.step(() => harness.hook().end());
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(2);
    expect(harness.net.channels[1].readyState).toBe("closed");
  });
});

// SYST-99: OpenAI replaces the session instructions for a response that supplies its own.
test.each([
  { when: "on first connection", reconnect: false, question: "Design a URL shortener." },
  { when: "after a reconnect before any turns", reconnect: true, question: "Design an online store that sells to ten million shoppers a day." },
])(
  "the OpenAI opening gives the model the practice question $when",
  async ({ reconnect, question }) => {
    const harness = (h = await startHarness("openai", question));
    await goLive(harness, "openai");
    if (reconnect) {
      await harness.step(() => harness.net.channel!.onclose?.());
      await harness.advance(DELAY);
      await harness.serverOpenai({ type: "session.updated" });
    }

    const requests = responseCreates(harness.net.channel!.sent);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toHaveProperty("response.instructions", expect.stringContaining(question));
    expect(requests[0]).toHaveProperty("response.instructions", expect.stringContaining(LIVE_OPENING_INSTRUCTION));
  },
);

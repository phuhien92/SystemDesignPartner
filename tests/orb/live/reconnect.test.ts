// Intent source: SYST-60 part 6 — OpenAI Speak gives up starting after 20 s and reconnects once, carrying the
// conversation so far; the captain's care condition is that each reconnect is a new paid session, so there is
// never more than one. The real hook and the real OpenAI adapter run against fake transports and a fake clock.
import { afterEach, describe, expect, test } from "vitest";
import { LIVE_OPENING_INSTRUCTION, LIVE_RESUME_INSTRUCTION } from "../../../src/features/chatbot/api/buildLiveInterviewerPrompt";
import { goLive, startHarness, type Harness } from "./harness";

let h: Harness | null = null;
afterEach(async () => {
  await h?.teardown();
  h = null;
});

async function startConnecting() {
  h = await startHarness("openai");
  await h.step(() => h!.hook().requestStart());
  await h.step(() => h!.hook().confirmStart());
  return h;
}

const responseCreates = (sent: Record<string, unknown>[]) => sent.filter((m) => m.type === "response.create");

describe("start limit", () => {
  test("a connection silent for 20 s is replaced by exactly one new connection that then goes live", async () => {
    const harness = await startConnecting();
    const first = harness.net.channel!;
    const firstOnMessage = first.onmessage!;
    await harness.advance(19_999);
    expect(harness.net.channels).toHaveLength(1);
    expect(harness.hook().live.status).toBe("connecting");

    await harness.advance(1);
    expect(harness.net.channels).toHaveLength(2);
    expect(first.readyState).toBe("closed");
    expect(harness.hook().live.notice).toBe("Reconnecting the live connection…");

    // The abandoned connection answering late changes nothing on the new one.
    firstOnMessage({ data: JSON.stringify({ type: "session.updated" }) });
    await harness.step();
    expect(responseCreates(harness.net.channels[1].sent)).toHaveLength(0);

    await harness.serverOpenai({ type: "session.updated" });
    expect(harness.hook().live.status).toBe("live");
    expect(responseCreates(harness.net.channels[1].sent)).toEqual([
      { type: "response.create", response: { instructions: LIVE_OPENING_INSTRUCTION } },
    ]);
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(2);
  });

  test("a second connection silent for 20 s ends the session with an error and opens no third", async () => {
    const harness = await startConnecting();
    await harness.advance(20_000);
    expect(harness.net.channels).toHaveLength(2);
    await harness.advance(20_000);
    expect(harness.hook().live.status).toBe("idle");
    expect(harness.hook().live.error).toBe("Could not start the live connection in time.");
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(2);
  });

  test("an offer answer arriving after its connection was abandoned is ignored", async () => {
    const harness = await startHarness("openai");
    let answerFirst: () => void = () => {};
    harness.net.signal = () => new Promise((resolve) => (answerFirst = () => resolve({ ok: true, sdp: "late" })));
    await harness.step(() => harness.hook().requestStart());
    await harness.step(() => harness.hook().confirmStart());
    await harness.advance(20_000);
    harness.net.signal = async () => ({ ok: true, sdp: "answer" });
    answerFirst();
    await harness.step();
    expect(harness.net.channels).toHaveLength(2);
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

  test("End pressed while reconnecting closes the new connection and opens nothing more", async () => {
    const harness = await startConnecting();
    await harness.advance(20_000);
    await harness.step(() => harness.hook().end());
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(2);
    expect(harness.net.channels[1].readyState).toBe("closed");
    expect(harness.hook().live.status).toBe("idle");
  });
});

describe("a live connection that drops", () => {
  async function talk() {
    h = await startHarness("openai");
    await goLive(h, "openai");
    await h.serverOpenai({ type: "response.output_audio_transcript.done", item_id: "a1", transcript: "Design a URL shortener." });
    await h.step(() => h!.hook().sendText("How many links a day?"));
    return h;
  }

  test("is replaced once, carrying every earlier turn in order and continuing instead of opening again", async () => {
    const harness = await talk();
    harness.net.channel!.onclose?.();
    await harness.step();
    expect(harness.net.channels).toHaveLength(2);
    await harness.serverOpenai({ type: "session.updated" });
    expect(harness.net.channels[1].sent.filter((m) => m.type !== "session.update")).toEqual([
      {
        type: "conversation.item.create",
        item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Design a URL shortener." }] },
      },
      {
        type: "conversation.item.create",
        item: { type: "message", role: "user", content: [{ type: "input_text", text: "How many links a day?" }] },
      },
      { type: "response.create", response: { instructions: LIVE_RESUME_INSTRUCTION } },
    ]);
    expect(harness.hook().live.captions.map((c) => c.text)).toEqual(["Design a URL shortener.", "How many links a day?"]);
  });

  test("a second drop ends the session with the error and opens no third connection", async () => {
    const harness = await talk();
    harness.net.channel!.onclose?.();
    await harness.step();
    await harness.serverOpenai({ type: "session.updated" });
    harness.net.channel!.onclose?.();
    await harness.step();
    expect(harness.hook().live.status).toBe("idle");
    expect(harness.hook().live.error).toBe("The live connection closed.");
    await harness.advance(10 * 60_000);
    expect(harness.net.channels).toHaveLength(2);
  });

  test("before any turn, the new connection makes the normal opening", async () => {
    h = await startHarness("openai");
    await goLive(h, "openai");
    h.net.channel!.onclose?.();
    await h.step();
    await h.serverOpenai({ type: "session.updated" });
    expect(responseCreates(h.net.channels[1].sent)).toEqual([
      { type: "response.create", response: { instructions: LIVE_OPENING_INSTRUCTION } },
    ]);
  });
});

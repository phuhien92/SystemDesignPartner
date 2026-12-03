// Intent source: SYST-60 part 5 — Gemini Speak retries the token request with a backoff, gives up starting after
// 15 seconds, and notices a link that has gone silent. The real hook and Gemini adapter run against fake
// transports and a fake clock, as in liveOrb.test.ts.
import { afterEach, describe, expect, test } from "vitest";
import { goLive, startHarness, type Harness } from "./harness";

let h: Harness | null = null;
afterEach(async () => {
  await h?.teardown();
  h = null;
});

const down = { ok: false as const, error: "Could not reach Google. Check your connection.", retryable: true as const };

async function begin() {
  h = await startHarness("gemini");
  return h;
}

describe("starting Gemini Speak on a bad network", () => {
  test("two failed token requests are retried after a backoff and the third starts the session", async () => {
    const h = await begin();
    let calls = 0;
    h.net.geminiToken = async () => (++calls < 3 ? down : { ok: true, token: "t" });
    await goLive(h, "gemini");
    await h.advance(500);
    await h.advance(1500);
    await h.serverGemini({ setupComplete: {} });
    expect(calls).toBe(3);
    expect(h.hook().live.status).toBe("live");
    expect(h.hook().live.error).toBeUndefined();
  });

  test("a rejected key is not retried", async () => {
    const h = await begin();
    let calls = 0;
    h.net.geminiToken = async () => {
      calls += 1;
      return { ok: false, error: "Google rejected the Gemini API key." };
    };
    await goLive(h, "gemini");
    await h.advance(5000);
    expect(calls).toBe(1);
    expect(h.hook().live.status).toBe("idle");
    expect(h.hook().live.error).toBe("Google rejected the Gemini API key.");
  });

  test("a token request that never answers ends the start after 15 seconds, not before", async () => {
    const h = await begin();
    h.net.geminiToken = () => new Promise(() => undefined);
    await goLive(h, "gemini");
    await h.advance(14_000);
    expect(h.hook().live.status).toBe("connecting");
    await h.advance(1_100);
    expect(h.hook().live.status).toBe("idle");
    expect(h.hook().live.error).toMatch(/in time/);
  });

  test("a connection that opens but never completes setup also ends after 15 seconds", async () => {
    const h = await begin();
    await h.step(() => h.hook().requestStart());
    await h.step(() => h.hook().confirmStart());
    await h.advance(15_100);
    expect(h.hook().live.status).toBe("idle");
    expect(h.hook().live.error).toMatch(/in time/);
  });
});

describe("a Gemini Speak session that goes quiet", () => {
  async function live() {
    const h = await begin();
    await goLive(h, "gemini");
    await h.step();
    return h;
  }
  const handle = { sessionResumptionUpdate: { resumable: true, newHandle: "h1" } };

  test("a typed line that gets no answer for 20 seconds reconnects from the saved handle", async () => {
    const h = await live();
    await h.serverGemini(handle);
    const sockets = h.net.sockets;
    await h.step(() => h.hook().sendText("hello"));
    await h.advance(19_000);
    expect(h.net.sockets).toBe(sockets);
    await h.advance(1_500);
    expect(h.net.sockets).toBe(sockets + 1);
    expect(h.hook().live.status).toBe("live");
  });

  test("without a saved handle the silent link ends the session", async () => {
    const h = await live();
    await h.step(() => h.hook().sendText("hello"));
    await h.advance(20_500);
    expect(h.hook().live.status).toBe("idle");
    expect(h.hook().live.error).toBeTruthy();
  });

  test("an answer inside 20 seconds keeps the link", async () => {
    const h = await live();
    await h.step(() => h.hook().sendText("hello"));
    await h.advance(15_000);
    await h.serverGemini({ serverContent: { turnComplete: true } });
    await h.advance(30_000);
    expect(h.hook().live.status).toBe("live");
  });

  test("a reconnect after a drop survives one failed token request", async () => {
    const h = await live();
    await h.serverGemini(handle);
    let calls = 0;
    h.net.geminiToken = async () => (++calls < 2 ? down : { ok: true, token: "t" });
    const sockets = h.net.sockets;
    await h.step(() => h.net.socket?.onclose?.());
    await h.advance(600);
    expect(calls).toBe(2);
    expect(h.net.sockets).toBe(sockets + 1);
    expect(h.hook().live.status).toBe("live");
  });
});

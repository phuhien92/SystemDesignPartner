// Intent source: SYST-60 part 3 — the 2-minute limit stays on until the whole reply body has arrived.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatCompletion } from "../../src/shared/lib/ai/chatCompletion";

const okBody = JSON.stringify({ choices: [{ message: { content: "hello" } }] });
const ask = () => chatCompletion("k", "m", [{ role: "user", content: "hi" }]);

function stallingResponse(signal: AbortSignal): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(okBody.slice(0, 10)));
      signal.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("chatCompletion body timeout", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rejects after 2 minutes when headers arrive but the body stalls", async () => {
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => stallingResponse(init.signal as AbortSignal));
    const assertion = expect(ask()).rejects.toThrow("Chat completion timed out after 2 minutes");
    await vi.advanceTimersByTimeAsync(120_001);
    await assertion;
  });

  it("returns the reply when the body arrives in time", async () => {
    vi.stubGlobal("fetch", async () => new Response(okBody, { status: 200 }));
    await expect(ask()).resolves.toBe("hello");
  });

  it("still retries a 503 and then succeeds", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () =>
      ++calls === 1 ? new Response("busy", { status: 503 }) : new Response(okBody, { status: 200 }),
    );
    const result = ask();
    await vi.advanceTimersByTimeAsync(1_001);
    await expect(result).resolves.toBe("hello");
    expect(calls).toBe(2);
  });

  // Intent source: SYST-106 — a reasoning model that spends its whole budget thinking replies with content: null,
  // which used to be stored as the interviewer's message and then broke draft saves and End.
  it("rejects a reply whose content is null instead of returning it", async () => {
    const nullBody = JSON.stringify({ choices: [{ finish_reason: "length", message: { content: null } }] });
    vi.stubGlobal("fetch", async () => new Response(nullBody, { status: 200 }));
    await expect(ask()).rejects.toThrow("returned no text");
  });
});

// Intent source: SYST-114 piece 6 - Stop on Keen's chat must cancel the request, and a cancel is not a timeout.
describe("chatCompletion cancelled by its caller", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rejects with an abort, not a timeout, and does not retry", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      calls++;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    });
    const stop = new AbortController();
    const result = chatCompletion("k", "m", [{ role: "user", content: "hi" }], { signal: stop.signal });
    stop.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(1);
  });
});

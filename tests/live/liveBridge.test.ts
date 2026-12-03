// Intent source: the review of the first build — the OpenAI key must live in OS secure storage,
// never reach the renderer, and never appear in errors.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLiveBridge } from "../../electron/liveBridge.ts";

function setup(opts: { hang?: boolean; signalTimeoutMs?: number; geminiKey?: string; secure?: boolean; plaintextBackend?: boolean; status?: number; body?: string } = {}) {
  let stored: Buffer | null = null;
  const calls: { url: string; init: RequestInit }[] = [];
  const bridge = createLiveBridge({
    safe: {
      isEncryptionAvailable: () => opts.secure !== false,
      getSelectedStorageBackend: () => (opts.secure === false || opts.plaintextBackend ? "basic_text" : "keychain"),
      encryptString: (s: string) => Buffer.from(`enc:${s}`),
      decryptString: (b: Buffer) => b.toString().slice(4),
    },
    file: {
      read: async () => stored,
      write: async (b: Buffer) => {
        stored = b;
      },
      remove: async () => {
        stored = null;
      },
    },
    geminiKey: async () => opts.geminiKey ?? "AIza-secret",
    now: () => Date.UTC(2026, 11, 2, 12, 0, 0),
    signalTimeoutMs: opts.signalTimeoutMs,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (opts.hang) {
        return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
      }
      return new Response(opts.body ?? "v=0\r\nanswer", { status: opts.status ?? 201 });
    }) as unknown as typeof fetch,
  });
  return { bridge, calls, stored: () => stored };
}

test("a key is saved encrypted and reported as stored without revealing it", async () => {
  const { bridge, stored } = setup();
  assert.deepEqual(await bridge.saveKey("sk-secret"), { ok: true });
  assert.deepEqual(await bridge.status(), { stored: true, secure: true });
  assert.equal(stored()!.toString(), "enc:sk-secret");
});

test("a key is refused when only plain-text storage exists", async () => {
  const { bridge, stored } = setup({ secure: false });
  const result = await bridge.saveKey("sk-secret");
  assert.equal(result.ok, false);
  assert.equal(stored(), null);
});

test("a key is refused when encryption reports available but the backend is plain text", async () => {
  const { bridge, stored } = setup({ plaintextBackend: true });
  assert.equal((await bridge.saveKey("sk-secret")).ok, false);
  assert.equal(stored(), null);
  assert.equal((await bridge.status()).secure, false);
});

test("signaling sends the stored key and the offer, and returns only the answer", async () => {
  const { bridge, calls } = setup();
  await bridge.saveKey("sk-secret");
  const result = await bridge.signal({ offerSdp: "v=0\r\noffer", model: "gpt-realtime-2.1-mini" });
  assert.deepEqual(result, { ok: true, sdp: "v=0\r\nanswer" });
  assert.equal(calls[0].url, "https://api.openai.com/v1/realtime/calls");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer sk-secret");
  assert.match(headers["Content-Type"], /^multipart\/form-data; boundary=/);
  const sent = String(calls[0].init.body);
  assert.match(sent, /name="sdp"/);
  assert.match(sent, /name="session"/);
  assert.ok(sent.includes("v=0\r\noffer"));
  assert.ok(sent.includes('"model":"gpt-realtime-2.1-mini"'));
});

test("a rejected call includes OpenAI's message and not the key", async () => {
  const { bridge } = setup({
    status: 400,
    body: JSON.stringify({ error: { message: "Unknown model" }, debug: "sk-secret" }),
  });
  await bridge.saveKey("sk-secret");
  const result = await bridge.signal({ offerSdp: "v=0\r\noffer", model: "m" });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /Unknown model/);
  assert.ok(!JSON.stringify(result).includes("sk-secret"));
});

test("a rejected key gives a plain message that does not contain the key", async () => {
  const { bridge } = setup({ status: 401, body: "bad key sk-secret" });
  await bridge.saveKey("sk-secret");
  const result = await bridge.signal({ offerSdp: "v=0\r\noffer", model: "m" });
  assert.equal(result.ok, false);
  assert.ok(!JSON.stringify(result).includes("sk-secret"));
});

test("a bad model name or a non-SDP offer is refused before any request", async () => {
  const { bridge, calls } = setup();
  await bridge.saveKey("sk-secret");
  assert.equal((await bridge.signal({ offerSdp: "v=0\r\noffer", model: "a&b=c" })).ok, false);
  assert.equal((await bridge.signal({ offerSdp: "hello", model: "m" })).ok, false);
  assert.equal(calls.length, 0);
});

test("signaling without a saved key fails and removing the key clears it", async () => {
  const { bridge } = setup();
  assert.equal((await bridge.signal({ offerSdp: "v=0\r\noffer", model: "m" })).ok, false);
  await bridge.saveKey("sk-secret");
  await bridge.clearKey();
  assert.deepEqual(await bridge.status(), { stored: false, secure: true });
});

test("a Gemini token is minted from the app's Gemini key with a one-use, short-lived request", async () => {
  const { bridge, calls } = setup({ body: JSON.stringify({ name: "auth_tokens/abc" }) });
  assert.deepEqual(await bridge.geminiToken(), { ok: true, token: "auth_tokens/abc" });
  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/auth_tokens");
  assert.equal((calls[0].init.headers as Record<string, string>)["x-goog-api-key"], "AIza-secret");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    uses: 1,
    expireTime: "2026-12-02T12:35:00.000Z",
    newSessionExpireTime: "2026-12-02T12:01:00.000Z",
  });
});

test("Gemini token failures give plain messages that never contain the key", async () => {
  const none = setup({ geminiKey: "  " });
  assert.equal((await none.bridge.geminiToken()).ok, false);
  assert.equal(none.calls.length, 0);
  const rejected = await setup({ status: 403, body: "bad key AIza-secret" }).bridge.geminiToken();
  assert.equal(rejected.ok, false);
  assert.ok(!JSON.stringify(rejected).includes("AIza-secret"));
  assert.equal((await setup({ body: "{}" }).bridge.geminiToken()).ok, false);
});

// Intent source: SYST-60 part 5 — Gemini Speak retries only token failures another attempt can clear.
test("Gemini token failures are marked retryable only for a busy or unreachable Google", async () => {
  for (const status of [429, 500, 503]) {
    const result = await setup({ status }).bridge.geminiToken();
    assert.equal(result.ok === false && result.retryable, true);
  }
  for (const status of [400, 403, 404]) {
    const result = await setup({ status }).bridge.geminiToken();
    assert.equal(result.ok === false && result.retryable, undefined);
  }
  const unreachable = createLiveBridge({
    safe: { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => "keychain", encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
    file: { read: async () => null, write: async () => undefined, remove: async () => undefined },
    geminiKey: async () => "AIza-secret",
    now: () => 0,
    fetch: (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch,
  });
  const result = await unreachable.geminiToken();
  assert.equal(result.ok === false && result.retryable, true);
});

// SYST-60 part 6: a request OpenAI never answers must not wait for Node's own multi-minute header timeout.
test("an offer request OpenAI never answers fails with a plain message at the signaling limit", async () => {
  const { bridge } = setup({ hang: true, signalTimeoutMs: 30 });
  await bridge.saveKey("sk-secret");
  const result = await bridge.signal({ offerSdp: "v=0\r\noffer", model: "m" });
  assert.deepEqual(result, { ok: false, error: "OpenAI did not answer in time. Check your connection and try again." });
});

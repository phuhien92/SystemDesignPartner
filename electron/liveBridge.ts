// Main-process side of live voice: the OpenAI key lives only here, in OS-backed
// storage, and the window gets session signaling without ever seeing it.
// No imports on purpose: tests/live runs this file directly under Node.

const CALLS_URL = "https://api.openai.com/v1/realtime/calls";
const GEMINI_TOKENS_URL = "https://generativelanguage.googleapis.com/v1beta/auth_tokens";
// The token can open one new connection within a minute and send for 35 minutes, which covers the
// 30 minute session cap; it is useless to anyone who finds it later.
const GEMINI_TOKEN_NEW_SESSION_MS = 60_000;
const GEMINI_TOKEN_LIFETIME_MS = 35 * 60_000;
const MODEL_PATTERN = /^[A-Za-z0-9._-]{1,80}$/;
const MAX_SDP_CHARS = 100_000;

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  // Linux only: "basic_text" means Electron would fall back to plaintext.
  getSelectedStorageBackend?(): string;
  encryptString(plain: string): Uint8Array;
  decryptString(encrypted: Uint8Array): string;
};

export type KeyFile = {
  read(): Promise<Uint8Array | null>;
  write(data: Uint8Array): Promise<void>;
  remove(): Promise<void>;
};

export type FetchLike = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string | FormData; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export type KeyStatus = { stored: boolean; secure: boolean };
export type BridgeResult<T> = ({ ok: true } & T) | { ok: false; error: string };

export type LiveBridge = {
  status(): Promise<KeyStatus>;
  saveKey(key: string): Promise<BridgeResult<object>>;
  clearKey(): Promise<void>;
  signal(request: { offerSdp: string; model: string }): Promise<BridgeResult<{ sdp: string }>>;
  // A short-lived token for one Gemini Live connection, minted from the Gemini key the app already holds.
  // retryable marks a failure another attempt can clear: no connection, or Google busy or down.
  geminiToken(): Promise<BridgeResult<{ token: string }> | { ok: false; error: string; retryable: true }>;
};

function realtimeCallBody(offerSdp: string, model: string): { contentType: string; body: string } {
  const boundary = `----SystemDesignAi${Math.random().toString(16).slice(2)}`;
  const session = JSON.stringify({ type: "realtime", model, audio: { output: { voice: "marin" } } });
  // Named fields, not file uploads. Electron's fetch drops FormData parts, so OpenAI reports sdp as missing.
  const body = [
    `--${boundary}`,
    'Content-Disposition: form-data; name="sdp"',
    "Content-Type: application/sdp",
    "",
    offerSdp,
    `--${boundary}`,
    'Content-Disposition: form-data; name="session"',
    "Content-Type: application/json",
    "",
    session,
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return { contentType: `multipart/form-data; boundary=${boundary}`, body };
}

function openAiSessionError(status: number, raw: string): string {
  let detail = "";
  try {
    const message = (JSON.parse(raw) as { error?: { message?: unknown } }).error?.message;
    if (typeof message === "string") detail = message;
  } catch {
    detail = "";
  }
  detail = detail.replace(/\s+/g, " ").trim().slice(0, 180);
  if (!detail) return `OpenAI could not start the session (status ${status}).`;
  return `OpenAI could not start the session (status ${status}): ${detail}`;
}

const SIGNAL_TIMEOUT_MS = 20 * 1000;

export function createLiveBridge(deps: { safe: SafeStorageLike; file: KeyFile; fetch: FetchLike; geminiKey: () => Promise<string>; now?: () => number; signalTimeoutMs?: number }): LiveBridge {
  const { safe, file, fetch, geminiKey } = deps;
  const now = deps.now ?? Date.now;

  function secure(): boolean {
    if (!safe.isEncryptionAvailable()) return false;
    return safe.getSelectedStorageBackend?.() !== "basic_text";
  }

  async function readKey(): Promise<string | null> {
    const stored = await file.read();
    if (!stored || !secure()) return null;
    try {
      return safe.decryptString(stored);
    } catch {
      return null;
    }
  }

  return {
    async status() {
      return { stored: (await file.read()) !== null, secure: secure() };
    },

    async saveKey(key) {
      const trimmed = key.trim();
      if (!trimmed) return { ok: false, error: "Enter an API key." };
      if (!secure()) {
        return { ok: false, error: "This computer has no secure key storage, so the key was not saved." };
      }
      await file.write(safe.encryptString(trimmed));
      return { ok: true };
    },

    async clearKey() {
      await file.remove();
    },

    async signal({ offerSdp, model }) {
      if (!MODEL_PATTERN.test(model)) return { ok: false, error: "The live voice model name is not valid." };
      if (typeof offerSdp !== "string" || !offerSdp.startsWith("v=0") || offerSdp.length > MAX_SDP_CHARS) {
        return { ok: false, error: "The audio connection request was not valid." };
      }
      const key = await readKey();
      if (!key) return { ok: false, error: "Add an OpenAI API key in Settings to use live voice." };
      const call = realtimeCallBody(offerSdp, model);
      // Without its own limit the request waits for Node's reply-header timeout of about 5 minutes, and an
      // abandoned one could still open a paid session long after the window gave up on it.
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), deps.signalTimeoutMs ?? SIGNAL_TIMEOUT_MS);
      const limit = abort.signal;
      try {
        const response = await fetch(CALLS_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": call.contentType },
          body: call.body,
          signal: limit,
        });
        if (response.status === 401 || response.status === 403) {
          return { ok: false, error: "OpenAI rejected the API key." };
        }
        const text = await response.text();
        if (!response.ok) return { ok: false, error: await openAiSessionError(response.status, text) };
        return { ok: true, sdp: text };
      } catch {
        return {
          ok: false,
          error: limit.aborted
            ? "OpenAI did not answer in time. Check your connection and try again."
            : "Could not reach OpenAI. Check your connection.",
        };
      } finally {
        clearTimeout(timer);
      }
    },

    async geminiToken() {
      const key = (await geminiKey()).trim();
      if (!key) return { ok: false, error: "Add a Gemini API key in Settings to use live voice." };
      const at = now();
      let response;
      try {
        response = await fetch(GEMINI_TOKENS_URL, {
          method: "POST",
          headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
          body: JSON.stringify({
            uses: 1,
            expireTime: new Date(at + GEMINI_TOKEN_LIFETIME_MS).toISOString(),
            newSessionExpireTime: new Date(at + GEMINI_TOKEN_NEW_SESSION_MS).toISOString(),
          }),
        });
      } catch {
        return { ok: false, error: "Could not reach Google. Check your connection.", retryable: true };
      }
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        return { ok: false, error: "Google rejected the Gemini API key." };
      }
      if (!response.ok) {
        const error = `Google could not start the session (status ${response.status}).`;
        return response.status === 429 || response.status >= 500 ? { ok: false, error, retryable: true } : { ok: false, error };
      }
      try {
        const token = (JSON.parse(await response.text()) as { name?: unknown }).name;
        if (typeof token === "string" && token) return { ok: true, token };
      } catch {
        // falls through to the generic failure below
      }
      return { ok: false, error: "Google sent an unexpected answer when starting the session." };
    },
  };
}

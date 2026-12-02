// Main-process side of live voice: the OpenAI key lives only here, in OS-backed
// storage, and the window gets session signaling without ever seeing it.
// No imports on purpose: tests/live runs this file directly under Node.

const CALLS_URL = "https://api.openai.com/v1/realtime/calls";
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
  init: { method: "POST"; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export type KeyStatus = { stored: boolean; secure: boolean };
export type BridgeResult<T> = ({ ok: true } & T) | { ok: false; error: string };

export type LiveBridge = {
  status(): Promise<KeyStatus>;
  saveKey(key: string): Promise<BridgeResult<object>>;
  clearKey(): Promise<void>;
  signal(request: { offerSdp: string; model: string }): Promise<BridgeResult<{ sdp: string }>>;
};

export function createLiveBridge(deps: { safe: SafeStorageLike; file: KeyFile; fetch: FetchLike }): LiveBridge {
  const { safe, file, fetch } = deps;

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
      let response;
      try {
        response = await fetch(`${CALLS_URL}?model=${encodeURIComponent(model)}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/sdp" },
          body: offerSdp,
        });
      } catch {
        return { ok: false, error: "Could not reach OpenAI. Check your connection." };
      }
      if (response.status === 401 || response.status === 403) {
        return { ok: false, error: "OpenAI rejected the API key." };
      }
      if (!response.ok) return { ok: false, error: `OpenAI could not start the session (status ${response.status}).` };
      return { ok: true, sdp: await response.text() };
    },
  };
}

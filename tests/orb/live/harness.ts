// Offline harness: the real useLiveInterview hook and the real OpenAI and Gemini session adapters run against
// fake transports (data channel, WebSocket, audio) and fake timers. Tests script what each service sends.
import { vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useLiveInterview, type LiveInterviewApi } from "../../../src/processes/chatbot/useLiveInterview";
import { orbState, type OrbState } from "../../../src/shared/lib/orb/orbState";

type Handler = ((event: { data: string }) => void) | null;

class FakeChannel {
  readyState = "connecting";
  onopen: (() => void) | null = null;
  onmessage: Handler = null;
  onclose: (() => void) | null = null;
  sent: Record<string, unknown>[] = [];
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }
  close() {
    this.readyState = "closed";
  }
}

class FakeSocket {
  static OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: Handler = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: Record<string, unknown>[] = [];
  constructor() {
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }
  close() {
    this.readyState = 3;
  }
}

class FakeSource {
  onended: (() => void) | null = null;
  buffer: unknown = null;
  connect() {}
  start() {}
  stop() {}
}

const track = { enabled: true, stop() {} };
const fakeStream = { getAudioTracks: () => [track], getTracks: () => [track] };

type TokenAnswer = { ok: true; token: string } | { ok: false; error: string; retryable?: true };
export type Net = {
  channel: FakeChannel | null;
  // Every data channel the session opened, oldest first: one per connection to the service.
  channels: FakeChannel[];
  // Every peer connection, oldest first; a test sets connectionState and calls onconnectionstatechange.
  peers: { connectionState: string; onconnectionstatechange: unknown }[];
  socket: FakeSocket | null;
  sources: FakeSource[];
  // What window.liveAPI.geminiToken answers; a test swaps it to script network trouble.
  geminiToken: () => Promise<TokenAnswer>;
  sockets: number;
  // What the offer exchange answers; a test swaps it to refuse or to never answer.
  signal: () => Promise<{ ok: true; sdp: string } | { ok: false; error: string }>;
};

export type Harness = {
  net: Net;
  hook: () => LiveInterviewApi;
  renders: () => number;
  orb: () => OrbState;
  cutInAt: () => number;
  // Wraps a script step so React flushes the state it causes, then lets pending promises run.
  step: (fn?: () => void | Promise<void>) => Promise<void>;
  advance: (ms: number) => Promise<void>;
  // What the service sends.
  serverOpenai: (event: Record<string, unknown>) => Promise<void>;
  serverGemini: (message: Record<string, unknown>) => Promise<void>;
  endPlayback: () => Promise<void>;
  teardown: () => Promise<void>;
};

const PCM = btoa("\0\0\0\0");
export const geminiAudio = { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm", data: PCM } }] } } };

export async function startHarness(provider: "openai" | "gemini", question = "Design a URL shortener."): Promise<Harness> {
  const net: Net = {
    channel: null,
    channels: [],
    peers: [],
    socket: null,
    sources: [],
    geminiToken: async () => ({ ok: true, token: "t" }),
    sockets: 0,
    signal: async () => ({ ok: true, sdp: "answer" }),
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  class FakePeer {
    iceGatheringState = "complete";
    connectionState = "connected";
    localDescription = { sdp: "offer" };
    ontrack: unknown = null;
    onconnectionstatechange: unknown = null;
    addEventListener() {}
    removeEventListener() {}
    addTrack() {}
    createDataChannel() {
      net.channel = new FakeChannel();
      net.channels.push(net.channel);
      this.channel = net.channel;
      return net.channel;
    }
    async createOffer() {
      return {};
    }
    async setLocalDescription() {}
    channel: FakeChannel | null = null;
    constructor() {
      net.peers.push(this);
    }
    async setRemoteDescription() {
      const channel = this.channel;
      if (channel) {
        channel.readyState = "open";
        channel.onopen?.();
      }
    }
    close() {}
  }
  class FakeContext {
    currentTime = 0;
    destination = {};
    audioWorklet = { addModule: async () => {} };
    createMediaStreamSource() {
      return { connect() {} };
    }
    createBuffer(_channels: number, length: number, rate: number) {
      return { duration: length / rate, copyToChannel() {} };
    }
    createBufferSource() {
      const source = new FakeSource();
      net.sources.push(source);
      return source;
    }
    async close() {}
  }
  vi.stubGlobal("RTCPeerConnection", FakePeer);
  vi.stubGlobal("Audio", class { autoplay = false; muted = false; srcObject: unknown = null; pause() {} });
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("AudioWorkletNode", class { port = {}; });
  vi.stubGlobal("WebSocket", class extends FakeSocket {
    constructor() {
      super();
      net.socket = this;
      net.sockets += 1;
    }
  });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => fakeStream } });
  vi.stubGlobal("document", { activeElement: null, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("window", {
    HTMLIFrameElement: class {},
    liveAPI: {
      keyStatus: async () => ({ stored: true, secure: true }),
      signal: () => net.signal(),
      geminiToken: () => net.geminiToken(),
    },
  });

  let current: LiveInterviewApi | null = null;
  let renders = 0;
  function Probe() {
    renders += 1;
    current = useLiveInterview({
      provider,
      onProviderChange: () => {},
      geminiKeySet: true,
      model: "model",
      question,
      scope: "scope",
      recordingWithAudio: false,
      chatMicActive: false,
    });
    return null;
  }
  // React only needs a node-shaped container to render a component that draws nothing.
  const doc = { addEventListener() {}, removeEventListener() {} };
  const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc, addEventListener() {}, removeEventListener() {}, textContent: "" };
  const root: Root = createRoot(container as unknown as HTMLElement);

  const step = async (fn?: () => void | Promise<void>) => {
    await act(async () => {
      await fn?.();
      await vi.advanceTimersByTimeAsync(0);
    });
  };
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  await step(() => {
    root.render(createElement(Probe) as ReactElement);
  });

  return {
    net,
    hook: () => current as LiveInterviewApi,
    renders: () => renders,
    orb: () => {
      const live = (current as LiveInterviewApi).live;
      return orbState({ ...live, awaitingReply: live.awaitingReplySince !== null });
    },
    cutInAt: () => (current as LiveInterviewApi).live.cutInAt,
    step,
    advance,
    serverOpenai: (event) => step(() => net.channel?.onmessage?.({ data: JSON.stringify(event) })),
    serverGemini: (message) => step(() => net.socket?.onmessage?.({ data: JSON.stringify(message) })),
    endPlayback: () =>
      step(() => {
        for (const source of net.sources) source.onended?.();
      }),
    teardown: async () => {
      await step(() => {
        (current as LiveInterviewApi).end();
      });
      await act(async () => root.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
  };
}

// Starts a session and plays the service's side of the handshake, ending with the session live and the
// opening requested.
export async function goLive(h: Harness, provider: "openai" | "gemini"): Promise<void> {
  await h.step(() => h.hook().requestStart());
  await h.step(() => h.hook().confirmStart());
  if (provider === "openai") {
    await h.serverOpenai({ type: "session.updated" });
  } else {
    await h.serverGemini({ setupComplete: {} });
  }
}

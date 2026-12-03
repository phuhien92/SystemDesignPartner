export const TRANSCRIPTION_IDLE_LIMIT_MS = 20_000;

export class TranscriptionIdleError extends Error {
  constructor(limitMs: number) {
    super(`Live transcription received nothing for ${Math.round(limitMs / 1000)} seconds`);
    this.name = "TranscriptionIdleError";
  }
}

export interface IdleWatchdog {
  /** Restart the countdown; call on every message from the server. */
  touch: () => void;
  stop: () => void;
}

/** Calls onIdle once if `touch` is not called for `limitMs`. Starts counting immediately. */
export function startIdleWatchdog(limitMs: number, onIdle: () => void): IdleWatchdog {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const arm = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      stopped = true;
      onIdle();
    }, limitMs);
  };
  arm();
  return {
    touch: () => {
      if (!stopped) arm();
    },
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

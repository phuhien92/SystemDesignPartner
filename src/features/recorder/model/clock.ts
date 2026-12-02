export type SessionClock = {
  startedAtMs: number;
  /** Set while paused. */
  pausedAtMs?: number;
  /** Paused time already closed by a resume. */
  totalPausedMs: number;
};

/** Audio time leaves out the spans where the recording was suspended (a Speak session); the session clock does not. */
export function audioToSessionMs(ms: number, gaps: readonly { startMs: number; endMs: number }[] = []): number {
  let t = ms;
  for (const gap of [...gaps].sort((a, b) => a.startMs - b.startMs)) {
    if (t >= gap.startMs) t += gap.endMs - gap.startMs;
  }
  return t;
}

/**
 * Milliseconds since the session started with every pause left out. Drawing events, chat turns, captions and
 * durationMs all read this one clock, so they stay aligned with recorded audio, which also skips pauses.
 */
export function activeElapsedMs(clock: SessionClock, now: number): number {
  const openPauseMs = clock.pausedAtMs ? now - clock.pausedAtMs : 0;
  return Math.max(0, now - clock.startedAtMs - clock.totalPausedMs - openPauseMs);
}

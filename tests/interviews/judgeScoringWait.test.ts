// Intent source: SYST-83 - a 35-minute Speak interview's scoring runs aborted at 2 minutes and gave 0 of 3 usable
// scores; scoring gets its own longer wait, keeps the two-of-three rule and names the runs that timed out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runJudge } from "../../src/features/judge/lib/runJudge";
import { REFERENCES } from "./reference";
import { scriptedModel } from "./reference/scripted";

const ref = REFERENCES[2];
const MINUTE = 60_000;

/** A fetch whose reply body arrives `afterMs` after the request, or aborts with the caller's signal first. */
function slowFetch(replyFor: (isScoringRun: boolean) => Promise<string>, afterMsFor: (n: number) => number) {
  let n = 0;
  return async (_url: string, init: RequestInit) => {
    const call = n++;
    const messages = JSON.parse(String(init.body)).messages as { content: string }[];
    const content = await replyFor(messages[0].content.includes("against a checklist"));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const timer = setTimeout(() => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content } }] })));
          controller.close();
        }, afterMsFor(call));
        init.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          controller.error(new DOMException("aborted", "AbortError"));
        });
      },
    });
    return new Response(stream, { status: 200 });
  };
}

describe("scoring a long interview", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gets usable scores when each of the three runs takes 3 minutes", async () => {
    const { chat } = scriptedModel(ref);
    // Replies come from the scripted model fed the real prompts, so only the wait is under test.
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const content = await chat("k", "m", body.messages, { temperature: body.temperature });
      return slowFetch(async () => content, () => 3 * MINUTE)(url, init);
    });
    const done = runJudge("k", "m", ref.session, () => undefined);
    // Three runs in parallel, then the write-up: two waits of 3 minutes.
    await vi.advanceTimersByTimeAsync(6 * MINUTE + 10);
    const report = await done;
    expect(report.runs).toMatchObject({ attempted: 3, succeeded: 3 });
  });

  it("names the runs that timed out and still scores on the other two", async () => {
    const { chat } = scriptedModel(ref);
    let call = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const content = await chat("k", "m", body.messages, { temperature: body.temperature });
      const stalls = body.messages[0].content.includes("against a checklist") && call++ === 1;
      return slowFetch(async () => content, () => (stalls ? 60 * MINUTE : MINUTE))(url, init);
    });
    const done = runJudge("k", "m", ref.session, () => undefined);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    const report = await done;
    expect(report.runs).toMatchObject({ attempted: 3, succeeded: 2 });
  });

  it("says which scoring runs timed out, and after how long, when fewer than two answer", async () => {
    vi.stubGlobal("fetch", slowFetch(async () => "{}", () => 60 * MINUTE));
    const done = runJudge("k", "m", ref.session, () => undefined);
    const assertion = expect(done).rejects.toThrow(
      "Only 0 of 3 scoring runs gave a usable answer, and two are needed: runs 1, 2 and 3 timed out after 6 minutes",
    );
    await vi.advanceTimersByTimeAsync(7 * MINUTE);
    await assertion;
  });
});

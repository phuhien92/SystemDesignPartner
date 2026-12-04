// Intent source: SYST-114 piece 7 - the interviewer chat's typed mode on Keen's chat gets Stop and Try again, and a
// dictated message keeps its voice label.
import { describe, expect, test } from "vitest";
import type { ChatMessage } from "@keen/design-system/react";
import { createInterviewerAdapter, type AskTurn } from "../../src/widgets/ChatbotPanel/interviewerAdapter";

const asked = { id: "keen-message-1", role: "user", content: "How many users?" } satisfies ChatMessage;
const signal = new AbortController().signal;

async function run(adapter: ReturnType<typeof createInterviewerAdapter>, message: ChatMessage) {
  const chunks: string[] = [];
  for await (const chunk of adapter.send({ messages: [message] }, signal)) chunks.push(chunk);
  return chunks;
}

describe("the interviewer chat's adapter", () => {
  test("asks a new question once and yields the reply whole", async () => {
    const calls: Array<[string, string, boolean]> = [];
    const ask: AskTurn = async (question, source, _signal, retry) => {
      calls.push([question, source, retry]);
      return "Assume ten million daily users.";
    };
    expect(await run(createInterviewerAdapter(() => ask), asked)).toEqual(["Assume ten million daily users."]);
    expect(calls).toEqual([["How many users?", "text", false]]);
  });

  test("Try again asks the failed question over as a retry, and the next question is new again", async () => {
    const retries: boolean[] = [];
    let failNext = true;
    const ask: AskTurn = async (_question, _source, _signal, retry) => {
      retries.push(retry);
      if (failNext) {
        failNext = false;
        throw new Error("Chat completion failed: 500");
      }
      return "Ten million.";
    };
    const adapter = createInterviewerAdapter(() => ask);
    await expect(run(adapter, asked)).rejects.toThrow("500");
    expect(await run(adapter, asked)).toEqual(["Ten million."]);
    await run(adapter, { ...asked, id: "keen-message-3" });
    expect(retries).toEqual([false, true, false]);
  });

  test("an empty result, which the process returns for a dropped reply, adds nothing", async () => {
    const adapter = createInterviewerAdapter(() => async () => "");
    expect(await run(adapter, asked)).toEqual([]);
  });

  test("a stopped request that finishes late leaves a newer failure's Try again mark alone", async () => {
    const first = new AbortController();
    let finishFirst: (reply: string) => void = () => undefined;
    const retries: boolean[] = [];
    let call = 0;
    const adapter = createInterviewerAdapter(() => (_question, _source, _signal, retry) => {
      retries.push(retry);
      call += 1;
      if (call === 1) return new Promise<string>((resolve) => (finishFirst = resolve));
      if (call === 2) return Promise.reject(new Error("usage limit"));
      return Promise.resolve("ok");
    });
    const stopped = (async () => {
      const chunks: string[] = [];
      for await (const chunk of adapter.send({ messages: [asked] }, first.signal)) chunks.push(chunk);
      return chunks;
    })();
    first.abort();
    const newer = { ...asked, id: "keen-message-3", content: "And the read path?" };
    await expect(run(adapter, newer)).rejects.toThrow("usage limit");
    finishFirst("late");
    expect(await stopped).toEqual([]);
    await run(adapter, newer);
    expect(retries).toEqual([false, false, true]);
  });

  test("a message with the voice detail is asked as dictation", async () => {
    const sources: string[] = [];
    const adapter = createInterviewerAdapter(() => async (_question, source) => {
      sources.push(source);
      return "Go on.";
    });
    await run(adapter, { ...asked, detail: "voice" });
    expect(sources).toEqual(["voice"]);
  });
});

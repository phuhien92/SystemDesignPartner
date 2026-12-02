import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatbotMessage } from "../../src/entities/chatbot";
import type { ChatgptPlanAPI } from "../../src/entities/chatgpt-plan/model/types";
import { askTypedInterviewer } from "../../src/features/chatbot/lib/askTypedInterviewer";
import { ChatgptPlanRouteError } from "../../src/features/chatbot/lib/askChatbotViaChatgptPlan";

// Intent: typed interviews stay on OpenRouter unless ChatGPT plan is chosen, and a failed plan
// turn never reaches OpenRouter (task constraint).
const history: ChatbotMessage[] = [
  { role: "user", text: "How many users?", timestamp: "t1", elapsedMs: 1, source: "text" },
  { role: "assistant", text: "About 100 million.", timestamp: "t2", elapsedMs: 2, source: "text" },
  { role: "user", text: "Read heavy?", timestamp: "t3", elapsedMs: 3, source: "text" },
];

const baseSettings = {
  openRouterApiKey: "sk-or-valid-key",
  fastModel: "google/gemini-3.1-flash-lite",
  chatgptPlanModel: "gpt-test-fast",
};

let openRouterFetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  openRouterFetch = vi.fn(async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: "OpenRouter reply" } }] })),
  );
  vi.stubGlobal("fetch", openRouterFetch);
});
afterEach(() => vi.unstubAllGlobals());

function planApi(chat: ChatgptPlanAPI["chat"]): Pick<ChatgptPlanAPI, "chat" | "listModels"> {
  return {
    chat,
    listModels: async () => ({ ok: true, value: [{ slug: "first-model", displayName: "First" }] }),
  };
}

describe("typed interviewer route", () => {
  it("keeps OpenRouter's request unchanged when the plan route is not chosen", async () => {
    const reply = await askTypedInterviewer(
      { ...baseSettings, typedInterviewProvider: "openrouter" },
      planApi(async () => {
        throw new Error("plan route must not be used");
      }),
      "Design a URL shortener",
      history,
      "Read heavy?",
    );
    expect(reply).toBe("OpenRouter reply");
    const [url, init] = openRouterFetch.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.messages[0].role).toBe("system");
    expect(body.temperature).toBe(0.6);
    expect(body.max_tokens).toBe(200);
  });

  it("sends the system prompt as instructions and the history once on the plan route", async () => {
    const chat = vi.fn<ChatgptPlanAPI["chat"]>(async () => ({ ok: true, value: "Mostly reads." }));
    const reply = await askTypedInterviewer(
      { ...baseSettings, typedInterviewProvider: "chatgpt-plan" },
      planApi(chat),
      "Design a URL shortener",
      history,
      "Read heavy?",
    );
    expect(reply).toBe("Mostly reads.");
    const turn = chat.mock.calls[0][0];
    expect(turn.model).toBe("gpt-test-fast");
    expect(turn.instructions).toContain("Design a URL shortener");
    expect(turn.input).toEqual([
      { role: "user", content: "How many users?" },
      { role: "assistant", content: "About 100 million." },
      { role: "user", content: "Read heavy?" },
    ]);
    expect(openRouterFetch).not.toHaveBeenCalled();
  });

  it("uses the first listed model when none is chosen", async () => {
    const chat = vi.fn<ChatgptPlanAPI["chat"]>(async () => ({ ok: true, value: "ok" }));
    await askTypedInterviewer(
      { ...baseSettings, chatgptPlanModel: "", typedInterviewProvider: "chatgpt-plan" },
      planApi(chat),
      "Q",
      history,
      "Read heavy?",
    );
    expect(chat.mock.calls[0][0].model).toBe("first-model");
  });

  it.each(["not-eligible", "usage-limit", "temporary", "not-signed-in"] as const)(
    "surfaces a %s refusal and never calls OpenRouter",
    async (kind) => {
      await expect(
        askTypedInterviewer(
          { ...baseSettings, typedInterviewProvider: "chatgpt-plan" },
          planApi(async () => ({ ok: false, error: { kind, message: `refused: ${kind}` } })),
          "Q",
          history,
          "Read heavy?",
        ),
      ).rejects.toSatisfy(
        (error) => error instanceof ChatgptPlanRouteError && error.kind === kind && error.message === `refused: ${kind}`,
      );
      expect(openRouterFetch).not.toHaveBeenCalled();
    },
  );
});

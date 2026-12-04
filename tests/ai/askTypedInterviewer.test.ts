// Intent source: SYST-114 piece 7 - OpenRouter gets the new question once, though the history it is handed already ends with it (the ChatGPT plan route's own input is checked in tests/chatgpt-plan/typedRoute.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatbotMessage } from "../../src/entities/chatbot";
import { askTypedInterviewer } from "../../src/features/chatbot/lib/askTypedInterviewer";

const turn = (role: ChatbotMessage["role"], text: string): ChatbotMessage => ({
  role,
  text,
  timestamp: "2026-12-04T10:00:00.000Z",
  elapsedMs: 0,
  source: "text",
});
// What the process hands the route: the earlier turns, then the candidate's new question.
const history = [turn("user", "Who are the users?"), turn("assistant", "Shoppers."), turn("user", "How many?")];

afterEach(() => vi.unstubAllGlobals());

describe("a typed turn's provider input", () => {
  it("carries the new question once on OpenRouter, which appends it itself", async () => {
    let body: { messages: Array<{ role: string; content: string }> } | undefined;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      body = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ choices: [{ message: { content: "Ten million." } }] }), { status: 200 });
    });
    const settings = { typedInterviewProvider: "openrouter", chatgptPlanModel: "", openRouterApiKey: "k", fastModel: "m" } as const;
    await askTypedInterviewer(settings, { chat: vi.fn(), listModels: vi.fn() }, "Design a shop", history, "How many?");
    expect(body?.messages.slice(1).map((m) => [m.role, m.content])).toEqual([
      ["user", "Who are the users?"],
      ["assistant", "Shoppers."],
      ["user", "How many?"],
    ]);
  });
});

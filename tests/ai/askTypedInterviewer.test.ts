// Intent source: SYST-114 piece 7 - Try again resends the original question once on both typed routes.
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
  it("carries the new question once on OpenRouter", async () => {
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

  it("carries the new question once on a ChatGPT plan", async () => {
    const chat = vi.fn(async () => ({ ok: true as const, value: "Ten million." }));
    const settings = { typedInterviewProvider: "chatgpt-plan", chatgptPlanModel: "gpt", openRouterApiKey: "", fastModel: "m" } as const;
    await askTypedInterviewer(settings, { chat, listModels: vi.fn() } as never, "Design a shop", history, "How many?");
    expect((chat.mock.calls[0] as unknown as [{ input: unknown }])[0].input).toEqual([
      { role: "user", content: "Who are the users?" },
      { role: "assistant", content: "Shoppers." },
      { role: "user", content: "How many?" },
    ]);
  });
});

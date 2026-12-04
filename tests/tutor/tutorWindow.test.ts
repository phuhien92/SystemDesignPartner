// Intent source: the request that the personal tutor window can expand or minimize, and be restored from either,
// keeping its conversation; and the follow-up ruling that the Clear conversation button stays in the expanded header.
// The real TutorPanel is rendered to markup, so these read the controls and conversation a person would get.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { TutorPanel } from "../../src/features/tutor";
import { minimizedTutorStatus, pageBesideTutor } from "../../src/features/tutor/model/tutorWindow";
import type { TutorThread } from "../../src/features/tutor";

const conversation: TutorThread = {
  status: "idle",
  messages: [
    { role: "user", text: "Why is this a hire and not a lean hire?" },
    {
      role: "assistant",
      text: "Your overall score was 4.8 against the Senior bar of 3.5, and no core area fell short. At 20:30 you answered overselling with a versioned stock write.",
    },
    { role: "user", text: "Why split the stock across ten rows?", atMs: 1_285_000 },
  ],
};

function render(thread: TutorThread, size: { expanded: boolean; minimized: boolean }): string {
  const noop = () => undefined;
  return renderToStaticMarkup(
    createElement(TutorPanel, {
      thread,
      chat: { attach: () => ({ token: Symbol("test"), detach: noop }), sync: noop, answer: () => Promise.resolve("") },
      getMoment: () => undefined,
      ...size,
      onOpenSettings: noop,
      onClear: noop,
      onToggleExpanded: noop,
      onMinimize: noop,
      onRestore: noop,
      onClose: noop,
    }),
  );
}

function headerButtons(html: string): string[] {
  const header = html.match(/<header class="keen-chat-header">([\s\S]*?)<\/header>/)?.[1] ?? "";
  return [...header.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
}

describe("the tutor window's controls", () => {
  test("docked, the header offers Clear, Minimize, Expand and Close", () => {
    expect(headerButtons(render(conversation, { expanded: false, minimized: false }))).toEqual([
      "Clear conversation",
      "Minimize tutor",
      "Expand tutor",
      "Close tutor",
    ]);
  });

  test("expanded, Clear stays beside Minimize, Shrink and Close", () => {
    const html = render(conversation, { expanded: true, minimized: false });
    expect(html).toMatch(/<aside class="tutor-panel is-expanded"/);
    expect(headerButtons(html)).toEqual(["Clear conversation", "Minimize tutor", "Shrink tutor", "Close tutor"]);
  });

  test("minimized, the bar offers Restore and Close, and the conversation stays mounted under it, hidden", () => {
    const html = render(conversation, { expanded: true, minimized: true });
    expect(html).toMatch(/<aside class="tutor-panel is-minimized"/);
    expect(headerButtons(html)).toEqual(["Restore tutor", "Close tutor"]);
    const log = html.match(/<div class="keen-chat-log"[^>]*>([\s\S]*?)<form/)?.[1] ?? "";
    expect(log).toContain("Why is this a hire and not a lean hire?");
    expect(log).toContain("At 20:30 you answered overselling with a versioned stock write.");
    expect(log).toContain("at 21:25 in the replay");
    expect(html).toMatch(/<form class="keen-chat-composer">[\s\S]*<textarea[^>]*class="keen-chat-input"/);
  });

  test("minimized while the tutor answers, the bar says Thinking", () => {
    const html = render({ ...conversation, status: "thinking" }, { expanded: false, minimized: true });
    expect(html.match(/<span class="tutor-bar-status" role="status">([\s\S]*?)<\/span>/)?.[1]).toMatch(/Thinking$/);
  });
});

describe("the page under the tutor", () => {
  test("docked narrows it, expanded covers it, and minimized from either size gives it back whole and usable", () => {
    expect(pageBesideTutor({ expanded: false, minimized: false })).toEqual({ narrowed: true, inert: false });
    expect(pageBesideTutor({ expanded: true, minimized: false })).toEqual({ narrowed: true, inert: true });
    expect(pageBesideTutor({ expanded: false, minimized: true })).toEqual({ narrowed: false, inert: false });
    expect(pageBesideTutor({ expanded: true, minimized: true })).toEqual({ narrowed: false, inert: false });
  });
});

describe("the minimized bar's status", () => {
  test("an answer that arrives while minimized reads New answer, a failed one Could not answer, and no change nothing", () => {
    const answered: TutorThread = {
      status: "idle",
      messages: [...conversation.messages, { role: "assistant", text: "Ten rows let ten checkouts write at once." }],
    };
    const failed: TutorThread = { ...conversation, status: "error", error: "OpenRouter did not answer in time." };
    expect(minimizedTutorStatus(answered, 3)).toBe("New answer");
    expect(minimizedTutorStatus(failed, 3)).toBe("Could not answer");
    expect(minimizedTutorStatus(conversation, 3)).toBeUndefined();
  });
});

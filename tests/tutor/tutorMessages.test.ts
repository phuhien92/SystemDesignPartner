// Intent source: SYST-94 approved plan, PR 2 - the Tutor shows the replay moment in the name line and has a Copy answer
// button under each Tutor answer whose text keeps the source links; SYST-114 piece 6 - the same on Keen's chat.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { TutorPanel, type TutorThread } from "../../src/features/tutor";
import { answerCopyText } from "../../src/features/tutor/lib/answerLinks";
import { tutorMessageDetail } from "../../src/features/tutor/lib/messageDetail";

const DELIVERY = "https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery";
const CONTENTION = "https://www.hellointerview.com/learn/system-design/patterns/dealing-with-contention";

describe("copying a tutor answer", () => {
  test("keeps the sources under the answer as titled addresses", () => {
    const text = `Claim stock atomically.\n\nSources:\n[Dealing with contention](${CONTENTION})\n${DELIVERY}`;
    expect(answerCopyText(text)).toBe(
      `Claim stock atomically.\n\nSources:\n- Dealing with contention: ${CONTENTION}\n- Delivery: ${DELIVERY}`,
    );
  });

  test("keeps the address of a link inside a sentence", () => {
    expect(answerCopyText(`Read [the contention guide](${CONTENTION}) first.`)).toBe(
      `Read the contention guide (${CONTENTION}) first.`,
    );
  });

  test("an answer without links copies as written", () => {
    expect(answerCopyText("Use one idempotency key.")).toBe("Use one idempotency key.");
  });
});

describe("the tutor's meta line", () => {
  test("names the replay moment a question was asked at, and nothing outside the replay", () => {
    expect(tutorMessageDetail(1_285_000)).toBe("at 21:25 in the replay");
    expect(tutorMessageDetail(undefined)).toBeUndefined();
  });
});

describe("the tutor's messages", () => {
  const noop = () => undefined;
  const render = (messages: TutorThread["messages"]) =>
    renderToStaticMarkup(
      createElement(TutorPanel, {
        thread: { status: "idle", messages },
        chat: { attach: () => ({ token: Symbol("test"), detach: noop }), sync: noop, answer: () => Promise.resolve("") },
        getMoment: () => undefined,
        expanded: false,
        minimized: false,
        onOpenSettings: noop,
        onClear: noop,
        onToggleExpanded: noop,
        onMinimize: noop,
        onRestore: noop,
        onClose: noop,
      }),
    );
  const html = render([
    { role: "user", text: "Why split the stock?", atMs: 1_285_000 },
    { role: "assistant", text: "To avoid one hot row." },
    { role: "assistant", text: "Also batch writes." },
  ]);

  test("name each speaker, with the replay moment beside the question's", () => {
    expect(html).toContain('<span class="keen-chat-name">You · at 21:25 in the replay</span>');
    expect(html.match(/<span class="keen-chat-name">Tutor<\/span>/g)).toHaveLength(2);
  });

  test("put a Copy answer button under each answer and none under a question", () => {
    expect(html.match(/<div class="keen-chat-actions">/g)).toHaveLength(2);
    expect(html.match(/Copy answer/g)).toHaveLength(2);
  });

  test("show the welcome only before the first question", () => {
    expect(html).not.toContain("your personal tutor.");
    expect(render([])).toContain("Hi, I&#x27;m your personal tutor.");
  });
});

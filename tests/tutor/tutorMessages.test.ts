// Intent source: SYST-94 approved plan, PR 2 - the Tutor uses the shared message parts, shows the replay moment in the
// meta line, and has a Copy answer button under each Tutor answer whose text keeps the source links.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { TutorPanel } from "../../src/features/tutor";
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
  const html = renderToStaticMarkup(
    createElement(TutorPanel, {
      thread: {
        status: "idle",
        messages: [
          { role: "user", text: "Why split the stock?", atMs: 1_285_000 },
          { role: "assistant", text: "To avoid one hot row." },
          { role: "assistant", text: "Also batch writes." },
        ],
      },
      expanded: false,
      minimized: false,
      onOpenSettings: noop,
      onAsk: noop,
      onRetry: noop,
      onClear: noop,
      onToggleExpanded: noop,
      onMinimize: noop,
      onRestore: noop,
      onClose: noop,
    }),
  );

  test("use the shared parts, with the replay moment beside the speaker", () => {
    expect(html).toContain('<div class="message-meta">You · at 21:25 in the replay</div>');
    expect(html).toContain('<div class="message-meta">Tutor</div>');
  });

  test("put a Copy answer button under each answer and none under a question", () => {
    expect(html.match(/<div class="message-actions">/g)).toHaveLength(2);
    expect(html.match(/Copy answer/g)).toHaveLength(2);
  });
});

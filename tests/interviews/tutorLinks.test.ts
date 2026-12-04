import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { openLinksInBrowser } from "../../electron/externalLinks";
import { TutorPanel, type TutorMessage } from "../../src/features/tutor";

// Intent source: the captain asked that the links under a tutor answer be clickable, like the link chips under an
// answer in their reference picture, opening the page in the system browser and only for http(s) addresses.

const DELIVERY = "https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery";
const CONTENTION = "https://www.hellointerview.com/learn/system-design/patterns/dealing-with-contention";
const MULTI_STEP = "https://www.hellointerview.com/learn/system-design/patterns/multi-step-processes";

const QUESTION: TutorMessage = { role: "user", text: "What should I read to do better on this question?" };
const ADVICE =
  "For an online store the checkout path decides the call. Show an atomic stock claim, a durable pending order and one payment idempotency key.";

type Anchor = { text: string; href: string; target: string; rel: string; chip: boolean };

/** The panel as it renders one tutor answer: every link in that answer, and the answer's text. */
function renderAnswer(answer: string): { anchors: Anchor[]; text: string } {
  const html = renderToStaticMarkup(
    createElement(TutorPanel, {
      thread: { messages: [QUESTION, { role: "assistant", text: answer }], status: "idle" },
      chat: { attach: () => ({ token: Symbol("test"), detach: () => {} }), sync: () => {}, answer: () => Promise.resolve("") },
      getMoment: () => undefined,
      expanded: false,
      minimized: false,
      onOpenSettings: () => {},
      onClear: () => {},
      onToggleExpanded: () => {},
      onMinimize: () => {},
      onRestore: () => {},
      onClose: () => {},
    }),
  );
  const answerHtml = html.slice(html.indexOf("keen-chat-message-assistant"));
  const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? "";
  const anchors = [...answerHtml.matchAll(/<a\b([^>]*)>(.*?)<\/a>/g)].map(([, attrs, inner]) => ({
    text: inner.replace(/<[^>]+>/g, ""),
    href: attr(attrs, "href"),
    target: attr(attrs, "target"),
    rel: attr(attrs, "rel"),
    chip: attr(attrs, "class") === "tutor-source",
  }));
  const text = answerHtml.match(/<div class="keen-chat-bubble">([\s\S]*?)(?:<ul class="tutor-sources"|<\/div>)/)?.[1].replace(/<[^>]+>/g, "") ?? "";
  return { anchors, text };
}

const chip = (text: string, href: string): Anchor => ({ text, href, target: "_blank", rel: "noreferrer", chip: true });

describe("tutor answer links", () => {
  it("turns the addresses an answer ends with into link chips that open outside the app", () => {
    const { anchors, text } = renderAnswer(`${ADVICE}\n\nThese three articles cover that path:\n${DELIVERY}\n${CONTENTION}\n${MULTI_STEP}`);
    expect(anchors).toEqual([
      chip("Delivery", DELIVERY),
      chip("Dealing with contention", CONTENTION),
      chip("Multi step processes", MULTI_STEP),
    ]);
    expect(text).toBe(`${ADVICE}\n\nThese three articles cover that path:`);
  });

  it("names each chip with the title the tutor gave it and drops a Sources label above them", () => {
    const { anchors, text } = renderAnswer(
      `${ADVICE}\n\nSources:\n- [System Design Delivery Framework](${DELIVERY})\n- Dealing with Contention: ${CONTENTION}\n- [Multi-step Processes](${MULTI_STEP})`,
    );
    expect(anchors).toEqual([
      chip("System Design Delivery Framework", DELIVERY),
      chip("Dealing with Contention", CONTENTION),
      chip("Multi-step Processes", MULTI_STEP),
    ]);
    expect(text).toBe(ADVICE);
  });

  it("keeps an address inside a sentence in place as a link, and never links a non-web address", () => {
    const { anchors, text } = renderAnswer(
      `Contention is when many buyers claim the last unit at once; ${CONTENTION}, covers it. ` +
        "[Open the notes](javascript:alert(1)) and [your file](file:///etc/hosts) are not web pages.",
    );
    expect(anchors).toEqual([{ text: CONTENTION, href: CONTENTION, target: "_blank", rel: "noreferrer", chip: false }]);
    expect(text).toBe(
      `Contention is when many buyers claim the last unit at once; ${CONTENTION}, covers it. ` +
        "[Open the notes](javascript:alert(1)) and [your file](file:///etc/hosts) are not web pages.",
    );
  });
});

describe("links opened from the app window", () => {
  // The handler the main process gives the app window for every target="_blank" link and window.open call.
  function windowOpenHandler() {
    const opened: string[] = [];
    let handler: ((details: { url: string }) => { action: string }) | undefined;
    openLinksInBrowser(
      { setWindowOpenHandler: (h) => void (handler = h as unknown as typeof handler) },
      async (url) => void opened.push(url),
    );
    if (!handler) throw new Error("openLinksInBrowser set no window open handler");
    return { open: handler, opened };
  }

  it("opens a web page in the system browser and no app window", () => {
    const { open, opened } = windowOpenHandler();
    expect(open({ url: DELIVERY })).toEqual({ action: "deny" });
    expect(opened).toEqual([DELIVERY]);
  });

  it("opens nothing for an address that is not a web page", () => {
    const { open, opened } = windowOpenHandler();
    for (const url of ["file:///etc/hosts", "javascript:alert(1)", "mailto:someone@example.com", "x-custom://open", "not a url"]) {
      expect(open({ url })).toEqual({ action: "deny" });
    }
    expect(opened).toEqual([]);
  });
});

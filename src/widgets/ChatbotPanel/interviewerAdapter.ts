import type { ChatMessage } from "@keen/design-system/react";

export type AskTurn = (question: string, source: "text" | "voice", signal: AbortSignal, retry: boolean) => Promise<string>;

// Keen's chat calls its adapter for a new question and again, with the same messages, for Try again. The adapter tells
// them apart by remembering which question failed, so the process asks it over without logging it a second time. An
// empty answer (Stop, or a practice that moved on) adds nothing to the conversation.
export function createInterviewerAdapter(getAsk: () => AskTurn) {
  let failedId: string | undefined;
  return {
    async *send(request: { messages: readonly ChatMessage[] }, signal: AbortSignal): AsyncGenerator<string> {
      const question = request.messages[request.messages.length - 1];
      let reply: string;
      try {
        reply = await getAsk()(question.content, question.detail === "voice" ? "voice" : "text", signal, failedId === question.id);
      } catch (error) {
        // A stopped request that fails late must not mark its question as the one Try again repeats.
        if (!signal.aborted) failedId = question.id;
        throw error;
      }
      // Nor may a stopped request that finishes late clear a newer failure's mark.
      if (signal.aborted) return;
      failedId = undefined;
      if (reply) yield reply;
    },
  };
}

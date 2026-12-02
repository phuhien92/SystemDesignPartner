import type {
  ChatgptPlanAPI,
  ChatgptPlanErrorKind,
  ChatgptPlanFailure,
} from "../../../entities/chatgpt-plan/model/types";
import type { ChatbotMessage } from "../../../entities/chatbot";
import { buildChatbotSystemPrompt } from "../api/buildChatbotPrompt";

export class ChatgptPlanRouteError extends Error {
  readonly kind: ChatgptPlanErrorKind;

  constructor(failure: ChatgptPlanFailure) {
    super(failure.message);
    this.name = "ChatgptPlanRouteError";
    this.kind = failure.kind;
  }
}

// `history` already ends with the candidate's new question. A failure here is surfaced to the
// person as is: this route never retries the turn on OpenRouter.
export async function askChatbotViaChatgptPlan(
  api: Pick<ChatgptPlanAPI, "chat" | "listModels">,
  model: string,
  interviewQuestion: string,
  history: ChatbotMessage[],
): Promise<string> {
  let slug = model.trim();
  if (!slug) {
    const models = await api.listModels();
    if (!models.ok) throw new ChatgptPlanRouteError(models.error);
    if (models.value.length === 0) {
      throw new ChatgptPlanRouteError({
        kind: "failed",
        message: "Your ChatGPT account lists no models for this app.",
      });
    }
    slug = models.value[0].slug;
  }

  const result = await api.chat({
    model: slug,
    instructions: buildChatbotSystemPrompt(interviewQuestion),
    input: history.map((message) => ({ role: message.role, content: message.text })),
  });
  if (!result.ok) throw new ChatgptPlanRouteError(result.error);
  return result.value;
}

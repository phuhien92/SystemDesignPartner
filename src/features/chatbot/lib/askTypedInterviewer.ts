import type { ChatbotMessage } from "../../../entities/chatbot";
import type { ChatgptPlanAPI } from "../../../entities/chatgpt-plan/model/types";
import type { Settings } from "../../../entities/settings/model/types";
import { askChatbotViaChatgptPlan } from "./askChatbotViaChatgptPlan";
import { askChatbot } from "./runChatbot";

type TypedRouteSettings = Pick<
  Settings,
  "typedInterviewProvider" | "chatgptPlanModel" | "openRouterApiKey" | "fastModel"
>;

// Chooses the billing route for one typed turn. A ChatGPT plan failure propagates to the caller
// and is never answered by OpenRouter, so a refused plan can't quietly turn into paid text.
export function askTypedInterviewer(
  settings: TypedRouteSettings,
  api: Pick<ChatgptPlanAPI, "chat" | "listModels">,
  interviewQuestion: string,
  history: ChatbotMessage[],
  question: string,
  signal?: AbortSignal,
): Promise<string> {
  if (settings.typedInterviewProvider === "chatgpt-plan") {
    return askChatbotViaChatgptPlan(api, settings.chatgptPlanModel, interviewQuestion, history);
  }
  // `history` already ends with the new question, and askChatbot appends the question itself.
  return askChatbot(settings.openRouterApiKey, settings.fastModel, interviewQuestion, history.slice(0, -1), question, signal);
}

import { chatCompletion } from "../../../shared/lib/ai/chatCompletion";
import type { JudgeReport, RecordingSession } from "../../../entities/recording";
import { buildTutorMessages } from "../api/buildTutorPrompt";
import type { TutorMessage } from "../model/types";

// Billed like the feedback it explains: the OpenRouter key and the smart model, never the ChatGPT plan.
export async function askTutor(
  apiKey: string,
  model: string,
  session: RecordingSession,
  report: JudgeReport | undefined,
  history: readonly TutorMessage[],
  signal?: AbortSignal,
): Promise<string> {
  const answer = await chatCompletion(apiKey, model, buildTutorMessages(session, report, history), { temperature: 0.4, signal });
  // Some models answer with null content (a refusal or only reasoning); show that as a failure, not a blank reply.
  const text = typeof answer === "string" ? answer.trim() : "";
  if (text === "") throw new Error("The model sent back an empty answer.");
  return text;
}

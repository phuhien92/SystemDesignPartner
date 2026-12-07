import { DEFAULT_SIZE, type Size } from "./size";

export type Settings = {
  openRouterApiKey: string;
  geminiApiKey: string;
  liveProvider: "gemini" | "openai";
  realtimeModel: string;
  audioModel: string;
  smartModel: string;
  fastModel: string;
  enableAudioRecording: boolean;
  enableAudioTranscription: boolean;
  enableJudge: boolean;
  enableQuestionGen: boolean;
  enableChatbot: boolean;
  /** Where typed interviewer replies are billed; "chatgpt-plan" never falls back to OpenRouter. */
  typedInterviewProvider: "openrouter" | "chatgpt-plan";
  /** ChatGPT model slug; empty means the first model the account lists. */
  chatgptPlanModel: string;
  /** Page zoom in percent. The main process owns it; saving the form never changes it. */
  size: Size;
};

export const defaultSettings: Settings = {
  openRouterApiKey: "",
  geminiApiKey: "",
  liveProvider: "gemini",
  realtimeModel: "gpt-realtime-2.1-mini",
  audioModel: "gemini-3.5-transcribe-live",
  smartModel: "nvidia/nemotron-3-ultra-550b-a55b:free",
  fastModel: "google/gemini-3.1-flash-lite",
  enableAudioRecording: true,
  enableAudioTranscription: true,
  enableJudge: true,
  enableQuestionGen: true,
  enableChatbot: true,
  typedInterviewProvider: "openrouter",
  chatgptPlanModel: "",
  size: DEFAULT_SIZE,
};
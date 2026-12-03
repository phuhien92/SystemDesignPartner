export type TutorMessage = {
  role: "user" | "assistant";
  text: string;
  /** A question asked from the replay: where the replay stood, on the session clock. */
  atMs?: number;
};

export type TutorThread = {
  messages: TutorMessage[];
  status: "idle" | "thinking" | "error";
  error?: string;
};

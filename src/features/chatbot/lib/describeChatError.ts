// Turns the raw failures of a typed interviewer reply (see chatCompletion) into one plain sentence.
export function describeChatError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/timed out/i.test(message)) {
    return "The interviewer took too long to answer. Try sending your message again.";
  }
  const status = /^Chat completion failed: (\d{3})/.exec(message)?.[1];
  if (status) {
    const code = Number(status);
    if (code === 401 || code === 403) return "OpenRouter rejected your API key. Check it in Settings.";
    if (code === 402) return "Your OpenRouter account is out of credit. Add credit, then try again.";
    if (code === 404) return "OpenRouter does not have the interviewer model you picked. Choose another in Settings.";
    if (code === 429) return "OpenRouter is busy right now. Wait a moment and send your message again.";
    if (code >= 500) return "OpenRouter had a problem on its side. Try sending your message again.";
    return "OpenRouter could not answer that message. Try sending it again.";
  }
  if (error instanceof TypeError || /failed to fetch|network/i.test(message)) {
    return "Could not reach the interviewer. Check your internet connection and try again.";
  }
  return message || "The interviewer could not answer. Try sending your message again.";
}

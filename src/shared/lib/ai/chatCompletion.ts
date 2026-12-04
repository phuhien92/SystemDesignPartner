const BASE_URL = "https://openrouter.ai/api/v1";
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 1000;
const DEFAULT_TIMEOUT_MS = 120_000;

export const TIMEOUT_ERROR_PREFIX = "Chat completion timed out after";

type OpenRouterHeaders = {
  Authorization: string;
  "Content-Type": string;
  "HTTP-Referer": string;
  "X-Title": string;
};

function makeHeaders(apiKey: string): OpenRouterHeaders {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "https://system-design-ai.local",
    "X-Title": "SystemDesignPartner",
  };
}

function isRetryable(error: unknown): boolean {
  if (isAbort(error)) return false;
  if (error instanceof TypeError) return true;
  return false;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function callerAbort(): DOMException {
  return new DOMException("The request was cancelled.", "AbortError");
}

function timeoutError(timeoutMs: number): Error {
  const minutes = timeoutMs / 60_000;
  return new Error(`${TIMEOUT_ERROR_PREFIX} ${minutes} ${minutes === 1 ? "minute" : "minutes"}`);
}

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export async function chatCompletion(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  options?: { temperature?: number; maxTokens?: number; timeoutMs?: number; signal?: AbortSignal },
): Promise<string> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // The caller cancelling is not a timeout: it throws the abort itself, which is also never retried.
    if (options?.signal?.aborted) throw callerAbort();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const cancel = () => controller.abort();
    options?.signal?.addEventListener("abort", cancel);

    // The limit covers the whole reply: it is cleared only after the body is read, so a body
    // that stalls once the headers have arrived still aborts.
    try {
      let response: Response;
      try {
        response = await fetch(`${BASE_URL}/chat/completions`, {
          method: "POST",
          headers: makeHeaders(apiKey),
          body: JSON.stringify({
            model,
            messages,
            ...(options?.temperature != null && { temperature: options.temperature }),
            ...(options?.maxTokens != null && { max_tokens: options.maxTokens }),
          }),
          signal: controller.signal,
        });
      } catch (err) {
        if (isAbort(err)) throw options?.signal?.aborted ? callerAbort() : timeoutError(timeoutMs);
        lastError = err;
        if (attempt < MAX_RETRIES && isRetryable(err)) {
          clearTimeout(timeout);
          await delay(INITIAL_RETRY_DELAY_MS * 2 ** attempt);
          continue;
        }
        throw err;
      }

      if (response.ok) {
        try {
          const data = await response.json();
          const content = data.choices[0].message.content;
          // A reasoning model that spends its whole token budget thinking sends content: null.
          if (typeof content !== "string") {
            throw new Error(`The model returned no text (finish reason: ${data.choices[0].finish_reason ?? "unknown"}). Try again or pick another model.`);
          }
          return content;
        } catch (err) {
          if (isAbort(err)) throw options?.signal?.aborted ? callerAbort() : timeoutError(timeoutMs);
          throw err;
        }
      }

      let errorBody: string;
      try {
        errorBody = await response.text();
      } catch (err) {
        if (isAbort(err)) throw options?.signal?.aborted ? callerAbort() : timeoutError(timeoutMs);
        throw err;
      }
      lastError = new Error(`Chat completion failed: ${response.status} ${errorBody}`);

      if (attempt < MAX_RETRIES && isRetryableStatus(response.status)) {
        clearTimeout(timeout);
        await delay(INITIAL_RETRY_DELAY_MS * 2 ** attempt);
        continue;
      }

      throw lastError;
    } finally {
      clearTimeout(timeout);
      options?.signal?.removeEventListener("abort", cancel);
    }
  }

  throw lastError;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

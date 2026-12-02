import type {
  ChatgptPlanErrorKind,
  ChatgptPlanTurn,
} from "../../src/entities/chatgpt-plan/model/types";
import { ChatgptPlanError } from "./errors";

// The plan route rejects system-role items and every sampling field, so the request carries
// only what OpenAI documents for it: the system prompt goes in `instructions`, the full history
// goes in `input`, and nothing is stored or continued server side.
export function buildResponsesBody(turn: ChatgptPlanTurn): Record<string, unknown> {
  return {
    model: turn.model,
    instructions: turn.instructions,
    input: turn.input.map((item) => ({ role: item.role, content: item.content })),
    store: false,
    stream: true,
  };
}

type ErrorShape = { code?: string; message?: string; param?: string };

const KIND_BY_CODE: Record<string, { kind: ChatgptPlanErrorKind; message: string }> = {
  subscription_sharing_user_not_eligible: {
    kind: "not-eligible",
    message:
      "Your ChatGPT plan, workspace or region can't be used with this app. Nothing was sent to another provider.",
  },
  subscription_sharing_usage_limit_exceeded: {
    kind: "usage-limit",
    message:
      "Usage limit reached. Review your plan or this app's limit in ChatGPT settings.",
  },
  subscription_sharing_usage_unavailable: {
    kind: "temporary",
    message: "ChatGPT couldn't check your plan usage right now. Try again shortly.",
  },
  subscription_sharing_user_unavailable: {
    kind: "temporary",
    message: "ChatGPT couldn't reach your account details right now. Try again shortly.",
  },
  subscription_sharing_unsupported_capability: {
    kind: "invalid-request",
    message: "ChatGPT plan use doesn't support part of this request.",
  },
  subscription_sharing_route_not_supported: {
    kind: "forbidden",
    message: "ChatGPT plan use doesn't support this request route.",
  },
  subscription_sharing_invalid_user: {
    kind: "auth",
    message: "ChatGPT couldn't validate your account. Sign in with ChatGPT again.",
  },
  chatpass_v2_scope_not_authorized: {
    kind: "forbidden",
    message: "ChatGPT didn't authorize this app for that action.",
  },
  chatpass_v2_invalid_authorization_context: {
    kind: "forbidden",
    message: "ChatGPT didn't authorize this app for that action.",
  },
};

export function classifyFailure(
  status: number | undefined,
  error: ErrorShape | undefined,
  detail: string | undefined,
  requestId: string | undefined,
): ChatgptPlanError {
  const known = error?.code ? KIND_BY_CODE[error.code] : undefined;
  const details = { code: error?.code, status, requestId };
  if (known) return new ChatgptPlanError(known.kind, known.message, details);

  const text = error?.message ?? detail;
  const suffix = text ? ` (${text})` : "";
  if (status === 401) {
    return new ChatgptPlanError(
      "auth",
      `ChatGPT didn't accept your sign-in. Sign in with ChatGPT again.${suffix}`,
      details,
    );
  }
  if (status === 403) {
    return new ChatgptPlanError(
      "forbidden",
      `ChatGPT plan use isn't allowed here, for example because of your region or policy.${suffix}`,
      details,
    );
  }
  if (status === 429) {
    return new ChatgptPlanError(
      "usage-limit",
      "Usage limit reached. Review your plan or this app's limit in ChatGPT settings.",
      details,
    );
  }
  if (status === 503) {
    return new ChatgptPlanError(
      "temporary",
      `ChatGPT plan use is temporarily unavailable, or not enabled yet.${suffix}`,
      details,
    );
  }
  return new ChatgptPlanError(
    "failed",
    `ChatGPT plan request failed${status ? ` (${status})` : ""}.${suffix}`,
    details,
  );
}

export async function failureFromResponse(response: Response): Promise<ChatgptPlanError> {
  const requestId = response.headers.get("x-request-id") ?? undefined;
  let error: ErrorShape | undefined;
  let detail: string | undefined;
  try {
    const body = (await response.json()) as { error?: ErrorShape; detail?: unknown };
    error = body.error;
    if (typeof body.detail === "string") detail = body.detail;
  } catch {
    // A pre-stream refusal may carry a non-JSON body; the status alone still classifies it.
  }
  return classifyFailure(response.status, error, detail, requestId);
}

type StreamEvent = {
  type?: string;
  delta?: string;
  response?: { error?: ErrorShape; incomplete_details?: { reason?: string } };
  code?: string;
  message?: string;
};

// A turn counts as done only at response.completed; a stream that just ends is an error.
export async function readResponseText(
  response: Response,
  requestId: string | undefined,
): Promise<string> {
  if (!response.body) {
    throw new ChatgptPlanError("incomplete", "ChatGPT returned no response stream.", { requestId });
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let completed = false;

  const handle = (rawEvent: string) => {
    const data = rawEvent
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return;
    let event: StreamEvent;
    try {
      event = JSON.parse(data) as StreamEvent;
    } catch {
      return;
    }
    switch (event.type) {
      case "response.output_text.delta":
        text += event.delta ?? "";
        break;
      case "response.completed":
        completed = true;
        break;
      case "response.failed":
        throw classifyFailure(undefined, event.response?.error, undefined, requestId);
      case "response.incomplete":
        throw new ChatgptPlanError(
          "incomplete",
          "The reply was cut short. Try sending your message again.",
          { code: event.response?.incomplete_details?.reason, requestId },
        );
      case "error":
        throw classifyFailure(undefined, { code: event.code, message: event.message }, undefined, requestId);
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        handle(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
      }
    }
    if (buffer.trim()) handle(buffer);
  } catch (error) {
    if (error instanceof ChatgptPlanError) throw error;
    throw new ChatgptPlanError("incomplete", "The connection to ChatGPT was interrupted.", { requestId });
  }

  if (!completed) {
    throw new ChatgptPlanError("incomplete", "The reply ended before it finished. Try again.", {
      requestId,
    });
  }
  if (!text.trim()) {
    throw new ChatgptPlanError("incomplete", "ChatGPT returned an empty reply.", { requestId });
  }
  return text;
}

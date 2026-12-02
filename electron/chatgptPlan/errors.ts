import type {
  ChatgptPlanErrorKind,
  ChatgptPlanFailure,
} from "../../src/entities/chatgpt-plan/model/types";

export class ChatgptPlanError extends Error {
  readonly kind: ChatgptPlanErrorKind;
  readonly code?: string;
  readonly status?: number;
  readonly requestId?: string;

  constructor(
    kind: ChatgptPlanErrorKind,
    message: string,
    details: { code?: string; status?: number; requestId?: string } = {},
  ) {
    super(message);
    this.name = "ChatgptPlanError";
    this.kind = kind;
    this.code = details.code;
    this.status = details.status;
    this.requestId = details.requestId;
  }
}

export function toFailure(error: unknown): ChatgptPlanFailure {
  if (error instanceof ChatgptPlanError) {
    return {
      kind: error.kind,
      message: error.message,
      code: error.code,
      status: error.status,
      requestId: error.requestId,
    };
  }
  return {
    kind: "failed",
    message: error instanceof Error ? error.message : "ChatGPT plan request failed",
  };
}

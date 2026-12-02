export type ChatgptPlanStatus = {
  state: "signed-out" | "signed-in" | "plan-disabled";
  email?: string;
  /** True until the person dismisses the one-time "You're using your ChatGPT plan" notice. */
  noticePending: boolean;
};

export type ChatgptPlanErrorKind =
  | "not-signed-in"
  | "plan-not-enabled"
  | "declined"
  | "cancelled"
  | "sign-in-failed"
  | "sign-in-timeout"
  | "not-eligible"
  | "usage-limit"
  | "forbidden"
  | "auth"
  | "temporary"
  | "invalid-request"
  | "incomplete"
  | "failed";

export type ChatgptPlanFailure = {
  kind: ChatgptPlanErrorKind;
  message: string;
  code?: string;
  status?: number;
  requestId?: string;
};

export type ChatgptPlanResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: ChatgptPlanFailure };

export type ChatgptPlanModel = {
  slug: string;
  displayName: string;
};

export type ChatgptPlanInputItem = {
  role: "user" | "assistant";
  content: string;
};

export type ChatgptPlanTurn = {
  model: string;
  instructions: string;
  input: ChatgptPlanInputItem[];
};

export type ChatgptPlanSignOutResult = {
  /** False when the refresh token could not be revoked remotely; local tokens are cleared either way. */
  revoked: boolean;
};

export type ChatgptPlanAPI = {
  status: () => Promise<ChatgptPlanResult<ChatgptPlanStatus>>;
  signIn: (differentAccount?: boolean) => Promise<ChatgptPlanResult<ChatgptPlanStatus>>;
  cancelSignIn: () => Promise<void>;
  signOut: () => Promise<ChatgptPlanResult<ChatgptPlanSignOutResult>>;
  acknowledgeNotice: () => Promise<void>;
  listModels: () => Promise<ChatgptPlanResult<ChatgptPlanModel[]>>;
  chat: (turn: ChatgptPlanTurn) => Promise<ChatgptPlanResult<string>>;
  openManageUsage: () => Promise<void>;
};

export const MANAGE_USAGE_URL = "https://chatgpt.com/settings/usage";

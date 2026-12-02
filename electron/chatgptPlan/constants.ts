export type OpenAiEndpoints = {
  issuer: string;
  authorizeUrl: string;
  tokenUrl: string;
  discoveryUrl: string;
  apiBase: string;
};

export const openAiEndpoints: OpenAiEndpoints = {
  issuer: "https://auth.openai.com",
  authorizeUrl: "https://auth.openai.com/api/accounts/authorize",
  tokenUrl: "https://auth.openai.com/api/accounts/oauth/token",
  discoveryUrl: "https://auth.openai.com/.well-known/openid-configuration",
  apiBase: "https://api.openai.com/v1",
};

export const DYNAMIC_CLIENT_ID = "dynamic_agent_client";

export const PLAN_SCOPE = "chatgpt.tokens.use.direct";

export const REQUESTED_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "resource.invoke",
  PLAN_SCOPE,
];

// Shown to the person on OpenAI's consent screen and must stay identical across
// installations; update it only when the shipped product name changes.
export const AGENT_NAME_HINT = "SystemDesignPartner";

export const CALLBACK_PATH = "/auth/callback";

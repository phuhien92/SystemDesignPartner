import { createHash, randomBytes } from "node:crypto";
import {
  AGENT_NAME_HINT,
  DYNAMIC_CLIENT_ID,
  REQUESTED_SCOPES,
  type OpenAiEndpoints,
} from "./constants";
import { ChatgptPlanError } from "./errors";

export function base64Url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

export function randomUrlToken(byteLength = 32): string {
  return base64Url(randomBytes(byteLength));
}

export function createPkce(): { verifier: string; challenge: string } {
  const verifier = randomUrlToken(48);
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

export type AuthorizeParams = {
  endpoints: OpenAiEndpoints;
  /** Issued client id for a returning account; omitted on first registration. */
  clientId?: string;
  hostId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  idTokenHint?: string;
  loginHint?: string;
  /** Without prompt=consent a returning sign-in skips the consent screen and can't grant plan use. */
  forceConsent?: boolean;
};

export function buildAuthorizeUrl(params: AuthorizeParams): string {
  const registering = !params.clientId;
  const query = new URLSearchParams();
  query.set("client_id", params.clientId ?? DYNAMIC_CLIENT_ID);
  if (registering) query.set("agent_name_hint", AGENT_NAME_HINT);
  query.set("ext_agent_host_id", params.hostId);
  if (params.idTokenHint) query.set("id_token_hint", params.idTokenHint);
  if (params.loginHint) query.set("login_hint", params.loginHint);
  if (params.forceConsent) query.set("prompt", "consent");
  query.set("response_type", "code");
  query.set("redirect_uri", params.redirectUri);
  query.set("scope", REQUESTED_SCOPES.join(" "));
  query.set("resource", params.endpoints.apiBase);
  query.set("state", params.state);
  query.set("nonce", params.nonce);
  query.set("code_challenge_method", "S256");
  query.set("code_challenge", params.codeChallenge);
  return `${params.endpoints.authorizeUrl}?${query.toString()}`;
}

export type CallbackResult = {
  code: string;
  clientId?: string;
};

export function interpretCallback(
  params: URLSearchParams,
  expectedState: string,
): CallbackResult {
  if (params.get("state") !== expectedState) {
    throw new ChatgptPlanError(
      "sign-in-failed",
      "The sign-in response did not match this attempt. Please try again.",
    );
  }
  const oauthError = params.get("error");
  if (oauthError === "access_denied") {
    throw new ChatgptPlanError(
      "declined",
      "ChatGPT plan use was declined, so the app is not using your plan.",
    );
  }
  if (oauthError) {
    throw new ChatgptPlanError("sign-in-failed", `ChatGPT sign-in failed (${oauthError}).`, {
      code: oauthError,
    });
  }
  const code = params.get("code");
  if (!code) {
    throw new ChatgptPlanError("sign-in-failed", "The sign-in response had no authorization code.");
  }
  return { code, clientId: params.get("client_id") ?? undefined };
}

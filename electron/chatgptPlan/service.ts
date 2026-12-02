import type {
  ChatgptPlanModel,
  ChatgptPlanSignOutResult,
  ChatgptPlanStatus,
  ChatgptPlanTurn,
} from "../../src/entities/chatgpt-plan/model/types";
import { DYNAMIC_CLIENT_ID, PLAN_SCOPE, type OpenAiEndpoints } from "./constants";
import type { CredentialStore, StoredCredentials } from "./credentialStore";
import { ChatgptPlanError } from "./errors";
import { verifyIdToken, type Jwks } from "./idToken";
import type { LoopbackListener } from "./loopback";
import {
  buildAuthorizeUrl,
  createPkce,
  interpretCallback,
  randomUrlToken,
} from "./oauth";
import { buildResponsesBody, failureFromResponse, readResponseText } from "./responses";

const REFRESH_MARGIN_MS = 60_000;
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 3;

export type ChatgptPlanDeps = {
  store: CredentialStore;
  endpoints: OpenAiEndpoints;
  fetch: typeof fetch;
  startLoopback: () => Promise<LoopbackListener>;
  openExternal: (url: string) => Promise<void>;
  now: () => number;
  /** Waits between bounded retries; injected so tests do not sleep. */
  sleep: (ms: number) => Promise<void>;
  signInTimeoutMs?: number;
  requestTimeoutMs?: number;
};

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  token_type?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
};

type Discovery = { jwks_uri: string; revocation_endpoint?: string; issuer?: string };

const UNUSABLE_REFRESH_ERRORS = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
]);

export class ChatgptPlanService {
  private refreshing?: Promise<StoredCredentials>;
  private pendingSignIn?: { listener: LoopbackListener; cancelled: boolean };

  constructor(private readonly deps: ChatgptPlanDeps) {}

  async status(): Promise<ChatgptPlanStatus> {
    const state = await this.deps.store.load();
    const credentials = state.credentials;
    if (!credentials) return { state: "signed-out", noticePending: false };
    const planEnabled = credentials.scopes.includes(PLAN_SCOPE);
    return {
      state: planEnabled ? "signed-in" : "plan-disabled",
      email: credentials.email,
      noticePending: planEnabled && !state.noticeAcknowledged,
    };
  }

  async acknowledgeNotice(): Promise<void> {
    await this.deps.store.update((state) => ({ ...state, noticeAcknowledged: true }));
  }

  cancelSignIn(): void {
    const pending = this.pendingSignIn;
    if (!pending) return;
    pending.cancelled = true;
    pending.listener.close();
  }

  async signIn(options: { differentAccount?: boolean } = {}): Promise<ChatgptPlanStatus> {
    if (this.pendingSignIn) {
      throw new ChatgptPlanError("sign-in-failed", "A ChatGPT sign-in is already in progress.");
    }
    // Switching revokes the current session first, then registers afresh. The saved registration
    // stays until the new account's ID token verifies, so a failed attempt keeps the old one.
    if (options.differentAccount) await this.signOut();
    const state = await this.deps.store.load();
    const registration = options.differentAccount ? undefined : state.registration;
    const pkce = createPkce();
    const oauthState = randomUrlToken();
    const nonce = randomUrlToken();

    const listener = await this.deps.startLoopback();
    const pending = { listener, cancelled: false };
    this.pendingSignIn = pending;
    const timer = setTimeout(
      () => listener.close(),
      this.deps.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS,
    );

    try {
      const authorizeUrl = buildAuthorizeUrl({
        endpoints: this.deps.endpoints,
        clientId: registration?.clientId,
        hostId: state.hostId,
        redirectUri: listener.redirectUri,
        state: oauthState,
        nonce,
        codeChallenge: pkce.challenge,
        idTokenHint: state.credentials?.id_token,
        loginHint: registration?.email,
        forceConsent: registration?.needsConsent,
      });
      await this.deps.openExternal(authorizeUrl);

      let params: URLSearchParams;
      try {
        params = await listener.callback;
      } catch {
        throw pending.cancelled
          ? new ChatgptPlanError("cancelled", "ChatGPT sign-in was cancelled.")
          : new ChatgptPlanError(
              "sign-in-timeout",
              "ChatGPT sign-in timed out. Press Continue with ChatGPT to try again.",
            );
      }

      let callback: ReturnType<typeof interpretCallback>;
      try {
        callback = interpretCallback(params, oauthState);
      } catch (error) {
        if (registration && error instanceof ChatgptPlanError && error.kind === "declined") {
          await this.setNeedsConsent(true);
        }
        throw error;
      }
      if (callback.clientId === DYNAMIC_CLIENT_ID) {
        throw new ChatgptPlanError("sign-in-failed", "ChatGPT registration was incomplete.");
      }
      // A returning account keeps its issued client; a different one in the callback is refused
      // rather than replacing the stored registration.
      if (registration && callback.clientId && callback.clientId !== registration.clientId) {
        throw new ChatgptPlanError(
          "sign-in-failed",
          "ChatGPT returned a different app registration than the one saved. Sign-in was refused.",
        );
      }
      const clientId = registration?.clientId ?? callback.clientId;
      if (!clientId) {
        throw new ChatgptPlanError("sign-in-failed", "ChatGPT registration was incomplete.");
      }

      const tokens = await this.requestTokens(
        new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code: callback.code,
          code_verifier: pkce.verifier,
          redirect_uri: listener.redirectUri,
          resource: this.deps.endpoints.apiBase,
        }),
        "sign-in-failed",
      );
      if (!tokens.access_token || !tokens.refresh_token || !tokens.id_token) {
        throw new ChatgptPlanError("sign-in-failed", "ChatGPT sign-in returned incomplete credentials.");
      }

      const jwks = await this.fetchJwks();
      const claims = verifyIdToken(tokens.id_token, {
        jwks,
        issuer: this.deps.endpoints.issuer,
        audience: clientId,
        nonce,
        nowSeconds: Math.floor(this.deps.now() / 1000),
      });
      if (registration && registration.subject !== claims.sub) {
        throw new ChatgptPlanError(
          "sign-in-failed",
          "That ChatGPT account doesn't match the one this app was registered with. Choose Use a different ChatGPT account to switch.",
        );
      }

      const credentials = this.credentialsFrom(tokens, {
        clientId,
        hostId: state.hostId,
        subject: claims.sub,
        email: claims.email,
        idToken: tokens.id_token,
        previousScopes: [],
      });
      await this.deps.store.update((current) => ({
        ...current,
        registration: {
          clientId,
          subject: claims.sub,
          email: claims.email,
          needsConsent: !credentials.scopes.includes(PLAN_SCOPE),
        },
        credentials,
      }));
      return this.status();
    } finally {
      clearTimeout(timer);
      listener.close();
      this.pendingSignIn = undefined;
    }
  }

  private async setNeedsConsent(needsConsent: boolean): Promise<void> {
    await this.deps.store.update((state) => ({
      ...state,
      registration: state.registration && { ...state.registration, needsConsent },
    }));
  }

  async signOut(): Promise<ChatgptPlanSignOutResult> {
    this.cancelSignIn();
    // A refresh already in flight would rotate the token being revoked and write it back.
    await this.refreshing?.catch(() => undefined);
    const { credentials } = await this.deps.store.load();
    let revoked = !credentials;
    if (credentials) {
      revoked = await this.revoke(credentials);
      await this.deps.store.update((state) => ({ ...state, credentials: undefined }));
    }
    return { revoked };
  }

  async listModels(): Promise<ChatgptPlanModel[]> {
    const accessToken = await this.accessToken();
    const body = await this.send(
      `${this.deps.endpoints.apiBase}/models`,
      { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } },
      async (response) =>
        (await response.json()) as {
          models?: Array<{ slug?: string; display_name?: string; visibility?: string }>;
        },
    );
    return (body.models ?? [])
      .filter((model) => model.visibility === "list" && model.slug)
      .map((model) => ({
        slug: model.slug as string,
        displayName: model.display_name ?? (model.slug as string),
      }));
  }

  async runTurn(turn: ChatgptPlanTurn): Promise<string> {
    const accessToken = await this.accessToken();
    return this.send(
      `${this.deps.endpoints.apiBase}/responses`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(buildResponsesBody(turn)),
      },
      (response) => readResponseText(response, response.headers.get("x-request-id") ?? undefined),
    );
  }

  // 4xx refusals are final, while 503s and dropped connections get a bounded retry; there is no
  // other billing route to try. The deadline covers reading the body too, so a stalled stream ends.
  private async send<T>(
    url: string,
    init: RequestInit,
    consume: (response: Response) => Promise<T>,
  ): Promise<T> {
    let lastError: ChatgptPlanError | undefined;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) await this.deps.sleep(1000 * 2 ** (attempt - 1));
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        this.deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS,
      );
      try {
        const response = await this.deps.fetch(url, { ...init, signal: controller.signal });
        if (response.ok) return await consume(response);
        const failure = await failureFromResponse(response);
        if (response.status === 503 && attempt < MAX_ATTEMPTS - 1) {
          lastError = failure;
          continue;
        }
        throw failure;
      } catch (error) {
        if (error instanceof ChatgptPlanError) throw error;
        lastError = new ChatgptPlanError(
          "temporary",
          "Couldn't reach ChatGPT. Check your connection and try again.",
        );
      } finally {
        clearTimeout(timeout);
      }
    }
    throw lastError ?? new ChatgptPlanError("failed", "ChatGPT plan request failed.");
  }

  private async accessToken(): Promise<string> {
    const { credentials } = await this.deps.store.load();
    if (!credentials) {
      throw new ChatgptPlanError("not-signed-in", "Sign in with ChatGPT in Settings to use your plan.");
    }
    if (!credentials.scopes.includes(PLAN_SCOPE)) {
      throw new ChatgptPlanError(
        "plan-not-enabled",
        "ChatGPT plan use isn't enabled for this sign-in. Choose Continue with ChatGPT in Settings to enable it.",
      );
    }
    if (credentials.expires_at - this.deps.now() > REFRESH_MARGIN_MS) {
      return credentials.access_token;
    }
    return (await this.refresh()).access_token;
  }

  // Refresh tokens rotate on every use, so concurrent callers share one in-flight refresh.
  private refresh(): Promise<StoredCredentials> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<StoredCredentials> {
    const { credentials } = await this.deps.store.load();
    if (!credentials) {
      throw new ChatgptPlanError("not-signed-in", "Sign in with ChatGPT in Settings to use your plan.");
    }
    let tokens: TokenResponse;
    try {
      tokens = await this.requestTokens(
        new URLSearchParams({
          grant_type: "refresh_token",
          client_id: credentials.client_id,
          refresh_token: credentials.refresh_token,
          resource: this.deps.endpoints.apiBase,
        }),
        "auth",
      );
    } catch (error) {
      if (error instanceof ChatgptPlanError && error.code && UNUSABLE_REFRESH_ERRORS.has(error.code)) {
        await this.deps.store.update((state) => ({ ...state, credentials: undefined }));
        throw new ChatgptPlanError(
          "auth",
          "Your ChatGPT sign-in expired. Sign in with ChatGPT again.",
          { code: error.code },
        );
      }
      throw error;
    }
    if (!tokens.access_token || !tokens.refresh_token) {
      throw new ChatgptPlanError("auth", "ChatGPT returned incomplete credentials. Sign in again.");
    }
    const next = this.credentialsFrom(tokens, {
      clientId: credentials.client_id,
      hostId: credentials.ext_agent_host_id,
      subject: credentials.subject,
      email: credentials.email,
      idToken: tokens.id_token ?? credentials.id_token,
      previousScopes: credentials.scopes,
    });
    // Write back only if the credentials are still the ones refreshed; a sign-out that landed
    // meanwhile must stay signed out.
    let stillCurrent = false;
    await this.deps.store.update((state) => {
      stillCurrent = state.credentials?.refresh_token === credentials.refresh_token;
      return stillCurrent ? { ...state, credentials: next } : state;
    });
    if (!stillCurrent) {
      throw new ChatgptPlanError("not-signed-in", "Sign in with ChatGPT in Settings to use your plan.");
    }
    return next;
  }

  private credentialsFrom(
    tokens: TokenResponse,
    context: {
      clientId: string;
      hostId: string;
      subject: string;
      email?: string;
      idToken: string;
      previousScopes: string[];
    },
  ): StoredCredentials {
    const now = this.deps.now();
    const granted = tokens.scope ? tokens.scope.split(/\s+/).filter(Boolean) : context.previousScopes;
    return {
      email: context.email,
      issuer: this.deps.endpoints.issuer,
      subject: context.subject,
      client_id: context.clientId,
      ext_agent_host_id: context.hostId,
      id_token: context.idToken,
      access_token: tokens.access_token as string,
      refresh_token: tokens.refresh_token as string,
      token_type: tokens.token_type ?? "Bearer",
      scopes: granted,
      expires_at: now + (tokens.expires_in ?? 3600) * 1000,
      saved_at: new Date(now).toISOString(),
    };
  }

  private async requestTokens(
    form: URLSearchParams,
    failureKind: "sign-in-failed" | "auth",
  ): Promise<TokenResponse> {
    let response: Response;
    try {
      response = await this.deps.fetch(this.deps.endpoints.tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
    } catch {
      throw new ChatgptPlanError("temporary", "Couldn't reach ChatGPT. Check your connection and try again.");
    }
    let body: TokenResponse = {};
    try {
      body = (await response.json()) as TokenResponse;
    } catch {
      // Non-JSON error bodies fall through to the status check below.
    }
    if (!response.ok) {
      const transient = response.status >= 500;
      throw new ChatgptPlanError(
        transient ? "temporary" : failureKind,
        transient
          ? "ChatGPT sign-in is temporarily unavailable. Try again shortly."
          : "ChatGPT sign-in was refused. Try signing in again.",
        { code: body.error, status: response.status },
      );
    }
    return body;
  }

  private async discovery(): Promise<Discovery> {
    const response = await this.deps.fetch(this.deps.endpoints.discoveryUrl);
    if (!response.ok) {
      throw new ChatgptPlanError("sign-in-failed", "Couldn't load ChatGPT's sign-in configuration.");
    }
    return (await response.json()) as Discovery;
  }

  private async fetchJwks(): Promise<Jwks> {
    const { jwks_uri } = await this.discovery();
    const response = await this.deps.fetch(jwks_uri);
    if (!response.ok) {
      throw new ChatgptPlanError("sign-in-failed", "Couldn't load ChatGPT's signing keys.");
    }
    return (await response.json()) as Jwks;
  }

  // Returns whether the refresh token was confirmed revoked; the caller clears tokens either way.
  private async revoke(credentials: StoredCredentials): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) await this.deps.sleep(1000 * 2 ** (attempt - 1));
      try {
        const { revocation_endpoint } = await this.discovery();
        if (!revocation_endpoint) return false;
        const response = await this.deps.fetch(revocation_endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token: credentials.refresh_token,
            token_type_hint: "refresh_token",
            client_id: credentials.client_id,
          }).toString(),
        });
        if (response.ok) return true;
        if (response.status < 500) return false;
      } catch {
        // Network failure: retry while the refresh token is still available.
      }
    }
    return false;
  }
}

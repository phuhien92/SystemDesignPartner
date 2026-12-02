import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { OpenAiEndpoints } from "../../electron/chatgptPlan/constants";

export type RecordedRequest = {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: string;
};

type Behavior = {
  /** Scope the token endpoint grants; defaults to the full requested set. */
  grantedScope: string;
  idTokenOverrides: Record<string, unknown>;
  signWithOtherKey: boolean;
  refreshError?: string;
  revokeStatus: number;
  responsesStatus: number;
  responsesBody?: unknown;
  /** SSE events for a 200 /responses reply; defaults to a completed "Hello" turn. */
  responsesEvents?: Array<Record<string, unknown>>;
  /** Statuses returned in order before falling through to responsesStatus/events. */
  responsesQueue: number[];
  tokenDelayMs: number;
  /** Leave the event stream open after the events, as a stalled connection would. */
  responsesStall?: boolean;
};

const FULL_SCOPE =
  "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";

export class FakeOpenAi {
  readonly requests: RecordedRequest[] = [];
  readonly behavior: Behavior = {
    grantedScope: FULL_SCOPE,
    idTokenOverrides: {},
    signWithOtherKey: false,
    revokeStatus: 200,
    responsesStatus: 200,
    responsesQueue: [],
    tokenDelayMs: 0,
  };
  endpoints!: OpenAiEndpoints;
  clientId = "oaiapp_test_client";
  subject = "user-123";
  email = "candidate@example.com";

  private server!: Server;
  private origin = "";
  private readonly key = generateKeyPairSync("rsa", { modulusLength: 2048 });
  private readonly otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
  private readonly codes = new Map<string, { nonce: string; clientId: string }>();
  private refreshCounter = 0;
  private accessCounter = 0;
  currentRefreshToken = "";

  async start(): Promise<void> {
    this.server = createServer((request, response) => void this.handle(request, response));
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    this.endpoints = {
      issuer: this.origin,
      authorizeUrl: `${this.origin}/authorize`,
      tokenUrl: `${this.origin}/token`,
      discoveryUrl: `${this.origin}/.well-known/openid-configuration`,
      apiBase: `${this.origin}/v1`,
    };
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  requestsTo(path: string): RecordedRequest[] {
    return this.requests.filter((entry) => entry.path === path);
  }

  /** Stands in for the browser: grants the code the app is waiting for. */
  async approve(authorizeUrl: string, overrides: Record<string, string | null> = {}): Promise<void> {
    const url = new URL(authorizeUrl);
    const code = `code-${this.codes.size + 1}`;
    this.codes.set(code, {
      nonce: url.searchParams.get("nonce") ?? "",
      clientId: url.searchParams.get("client_id") === "dynamic_agent_client"
        ? this.clientId
        : (url.searchParams.get("client_id") as string),
    });
    const callback = new URL(url.searchParams.get("redirect_uri") as string);
    const values: Record<string, string | null> = {
      code,
      state: url.searchParams.get("state"),
      scope: this.behavior.grantedScope,
      client_id: url.searchParams.get("client_id") === "dynamic_agent_client" ? this.clientId : null,
      ...overrides,
    };
    for (const [name, value] of Object.entries(values)) {
      if (value !== null) callback.searchParams.set(name, value);
    }
    await fetch(callback);
  }

  async deny(authorizeUrl: string): Promise<void> {
    const url = new URL(authorizeUrl);
    const callback = new URL(url.searchParams.get("redirect_uri") as string);
    callback.searchParams.set("error", "access_denied");
    callback.searchParams.set("state", url.searchParams.get("state") as string);
    await fetch(callback);
  }

  private signIdToken(claims: Record<string, unknown>, privateKey: KeyObject): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const head = encode({ alg: "RS256", kid: "test-key", typ: "JWT" });
    const body = encode(claims);
    const signature = createSign("RSA-SHA256").update(`${head}.${body}`).sign(privateKey);
    return `${head}.${body}.${signature.toString("base64url")}`;
  }

  private tokenBody(clientId: string, nonce: string | undefined): Record<string, unknown> {
    this.accessCounter += 1;
    this.currentRefreshToken = `refresh-${++this.refreshCounter}`;
    const nowSeconds = Math.floor(Date.now() / 1000);
    const claims = {
      iss: this.origin,
      aud: clientId,
      sub: this.subject,
      email: this.email,
      exp: nowSeconds + 3600,
      iat: nowSeconds,
      nonce,
      ...this.behavior.idTokenOverrides,
    };
    return {
      access_token: `access-${this.accessCounter}`,
      refresh_token: this.currentRefreshToken,
      id_token: this.signIdToken(
        claims,
        this.behavior.signWithOtherKey ? this.otherKey.privateKey : this.key.privateKey,
      ),
      token_type: "Bearer",
      expires_in: 3600,
      scope: this.behavior.grantedScope,
    };
  }

  private async handle(request: IncomingMessage, response: import("node:http").ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    const path = (request.url ?? "").split("?")[0];
    this.requests.push({ method: request.method ?? "", path, headers: request.headers, body });
    const json = (status: number, value: unknown) =>
      response.writeHead(status, { "Content-Type": "application/json", "x-request-id": "req_test" }).end(JSON.stringify(value));

    if (path === "/.well-known/openid-configuration") {
      return json(200, {
        issuer: this.origin,
        jwks_uri: `${this.origin}/jwks`,
        revocation_endpoint: `${this.origin}/revoke`,
      });
    }
    if (path === "/jwks") {
      const jwk = this.key.publicKey.export({ format: "jwk" });
      return json(200, { keys: [{ ...jwk, kid: "test-key", use: "sig", alg: "RS256" }] });
    }
    if (path === "/token") {
      if (this.behavior.tokenDelayMs) await new Promise((r) => setTimeout(r, this.behavior.tokenDelayMs));
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "authorization_code") {
        const issued = this.codes.get(form.get("code") ?? "");
        if (!issued) return json(400, { error: "invalid_grant" });
        return json(200, this.tokenBody(form.get("client_id") ?? issued.clientId, issued.nonce));
      }
      if (this.behavior.refreshError) return json(400, { error: this.behavior.refreshError });
      if (form.get("refresh_token") !== this.currentRefreshToken) return json(400, { error: "refresh_token_reused" });
      return json(200, this.tokenBody(form.get("client_id") as string, undefined));
    }
    if (path === "/revoke") {
      return response.writeHead(this.behavior.revokeStatus).end();
    }
    if (path === "/v1/models") {
      return json(200, {
        models: [
          { slug: "gpt-test-fast", display_name: "GPT Test Fast", visibility: "list" },
          { slug: "gpt-test-hidden", display_name: "Hidden", visibility: "hide" },
        ],
      });
    }
    if (path === "/v1/responses") {
      const queued = this.behavior.responsesQueue.shift();
      const status = queued ?? this.behavior.responsesStatus;
      if (status !== 200) {
        return json(status, this.behavior.responsesBody ?? { detail: "refused" });
      }
      const events = this.behavior.responsesEvents ?? [
        { type: "response.output_text.delta", delta: "Around 100 million " },
        { type: "response.output_text.delta", delta: "monthly users." },
        { type: "response.completed", response: {} },
      ];
      response.writeHead(200, { "Content-Type": "text/event-stream", "x-request-id": "req_test" });
      for (const event of events) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      if (this.behavior.responsesStall) return;
      return response.end();
    }
    response.writeHead(404).end();
  }
}

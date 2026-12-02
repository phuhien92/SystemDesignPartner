import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPkce } from "../../electron/chatgptPlan/oauth";
import { startLoopbackListener } from "../../electron/chatgptPlan/loopback";
import { CredentialStore } from "../../electron/chatgptPlan/credentialStore";
import { makeHarness, type Harness } from "./harness";

// Intent: SYST-16 sign-in constraints (docs: Registration and sign-in).
let h: Harness;
beforeEach(async () => {
  h = await makeHarness();
});
afterEach(async () => {
  await h.cleanup();
});

describe("authorization request", () => {
  it("registers dynamically with PKCE, loopback redirect, scopes and resource", async () => {
    await h.service.signIn();
    const url = new URL(h.authorizeUrls[0]);
    const p = url.searchParams;
    const state = await h.store.load();

    expect(`${url.origin}${url.pathname}`).toBe(h.fake.endpoints.authorizeUrl);
    expect(p.get("client_id")).toBe("dynamic_agent_client");
    expect(p.get("agent_name_hint")).toBe("SystemDesignPartner");
    expect(p.get("ext_agent_host_id")).toBe(state.hostId);
    expect(state.hostId).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(p.get("response_type")).toBe("code");
    expect(p.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(p.get("scope")).toBe(
      "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    );
    expect(p.get("resource")).toBe(h.fake.endpoints.apiBase);
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("state")).toBeTruthy();
    expect(p.get("nonce")).toBeTruthy();
    expect(p.get("id_token_hint")).toBeNull();
  });

  it("derives the PKCE challenge as unpadded base64url SHA-256 of the verifier", () => {
    const { verifier, challenge } = createPkce();
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(challenge).not.toContain("=");
  });

  it("sends the code verifier and the same redirect URI and resource in the exchange", async () => {
    await h.service.signIn();
    const authorize = new URL(h.authorizeUrls[0]).searchParams;
    const exchange = new URLSearchParams(h.fake.requestsTo("/token")[0].body);
    expect(exchange.get("grant_type")).toBe("authorization_code");
    expect(exchange.get("client_id")).toBe("oaiapp_test_client");
    expect(exchange.get("redirect_uri")).toBe(authorize.get("redirect_uri"));
    expect(exchange.get("resource")).toBe(h.fake.endpoints.apiBase);
    expect(createHash("sha256").update(exchange.get("code_verifier") as string).digest("base64url")).toBe(
      authorize.get("code_challenge"),
    );
    expect(exchange.get("client_secret")).toBeNull();
  });

  it("reuses the issued client, host id and hints on a returning sign-in without the name hint", async () => {
    await h.service.signIn();
    await h.service.signOut();
    await h.service.signIn();
    const first = new URL(h.authorizeUrls[0]).searchParams;
    const second = new URL(h.authorizeUrls[1]).searchParams;
    expect(second.get("client_id")).toBe("oaiapp_test_client");
    expect(second.get("agent_name_hint")).toBeNull();
    expect(second.get("ext_agent_host_id")).toBe(first.get("ext_agent_host_id"));
    expect(second.get("login_hint")).toBe("candidate@example.com");
    expect(second.get("state")).not.toBe(first.get("state"));
    expect(second.get("nonce")).not.toBe(first.get("nonce"));
  });
});

describe("enabling plan use after a sign-in without it", () => {
  const promptOf = (index: number) => new URL(h.authorizeUrls[index]).searchParams.get("prompt");

  it("asks for the consent screen until plan permission is granted", async () => {
    h.fake.behavior.grantedScope = "email offline_access openid profile resource.invoke";
    await h.service.signIn();
    expect(promptOf(0)).toBeNull();

    await h.service.signOut();
    h.fake.behavior.grantedScope =
      "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
    expect((await h.service.signIn()).state).toBe("signed-in");
    expect(promptOf(1)).toBe("consent");

    await h.service.signOut();
    await h.service.signIn();
    expect(promptOf(2)).toBeNull();
  });

  it("asks for consent again after a returning account declined it", async () => {
    await h.service.signIn();
    await h.service.signOut();
    h.browser.action = (url, fake) => fake.deny(url);
    await expect(h.service.signIn()).rejects.toMatchObject({ kind: "declined" });
    h.browser.action = (url, fake) => fake.approve(url);
    await h.service.signIn();
    expect(promptOf(2)).toBe("consent");
  });
});

describe("sign-in result", () => {
  it("stores credentials owner-only and reports status without tokens", async () => {
    const status = await h.service.signIn();
    expect(status).toEqual({ state: "signed-in", email: "candidate@example.com", noticePending: true });
    expect(JSON.stringify(status)).not.toContain("access-");
    expect((await stat(h.storePath)).mode & 0o777).toBe(0o600);

    const saved = (await h.store.load()).credentials;
    expect(saved?.client_id).toBe("oaiapp_test_client");
    expect(saved?.scopes).toContain("chatgpt.tokens.use.direct");
    expect(saved?.refresh_token).toBe(h.fake.currentRefreshToken);
  });

  it("shows the plan notice once", async () => {
    await h.service.signIn();
    await h.service.acknowledgeNotice();
    expect((await h.service.status()).noticePending).toBe(false);
  });

  it("keeps the sign-in but blocks inference when the plan scope was not granted", async () => {
    h.fake.behavior.grantedScope = "email offline_access openid profile resource.invoke";
    const status = await h.service.signIn();
    expect(status.state).toBe("plan-disabled");
    await expect(
      h.service.runTurn({ model: "m", instructions: "i", input: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({ kind: "plan-not-enabled" });
    expect(h.fake.requestsTo("/v1/responses")).toHaveLength(0);
  });
});

describe("sign-in rejections", () => {
  const expectRejected = async (kind: string) => {
    await expect(h.service.signIn()).rejects.toMatchObject({ kind });
    expect((await h.store.load()).credentials).toBeUndefined();
  };

  it("rejects an ID token for another audience", async () => {
    h.fake.behavior.idTokenOverrides = { aud: "oaiapp_someone_else" };
    await expectRejected("sign-in-failed");
  });

  it("rejects an ID token from another issuer", async () => {
    h.fake.behavior.idTokenOverrides = { iss: "https://evil.example" };
    await expectRejected("sign-in-failed");
  });

  it("rejects an expired ID token", async () => {
    h.fake.behavior.idTokenOverrides = { exp: Math.floor(Date.now() / 1000) - 10 };
    await expectRejected("sign-in-failed");
  });

  it("rejects a replayed nonce", async () => {
    h.fake.behavior.idTokenOverrides = { nonce: "someone-elses-nonce" };
    await expectRejected("sign-in-failed");
  });

  it("rejects an ID token signed by an unpublished key", async () => {
    h.fake.behavior.signWithOtherKey = true;
    await expectRejected("sign-in-failed");
  });

  it("rejects a callback whose state is not the one sent", async () => {
    h.browser.action = (url, fake) => fake.approve(url, { state: "forged" });
    await expectRejected("sign-in-failed");
    expect(h.fake.requestsTo("/token")).toHaveLength(0);
  });

  it("stops without exchanging a code when consent is declined", async () => {
    h.browser.action = (url, fake) => fake.deny(url);
    await expectRejected("declined");
    expect(h.fake.requestsTo("/token")).toHaveLength(0);
  });

  it("treats a registration with no issued client id as incomplete", async () => {
    h.browser.action = (url, fake) => fake.approve(url, { client_id: null });
    await expectRejected("sign-in-failed");
  });

  it("refuses a different client id on a returning sign-in", async () => {
    await h.service.signIn();
    await h.service.signOut();
    h.browser.action = (url, fake) => fake.approve(url, { client_id: "oaiapp_other" });
    await expect(h.service.signIn()).rejects.toMatchObject({ kind: "sign-in-failed" });
    expect((await h.store.load()).registration?.clientId).toBe("oaiapp_test_client");
  });

  it("times out when the browser never answers", async () => {
    h.browser.action = async () => undefined;
    await expectRejected("sign-in-timeout");
  });

  it("can be cancelled while waiting", async () => {
    h.browser.action = async () => {
      setTimeout(() => h.service.cancelSignIn(), 20);
    };
    await expectRejected("cancelled");
  });
});

// Intent: captain's answer on the review question about switching ChatGPT accounts.
describe("switching ChatGPT accounts", () => {
  it("refuses another account on a plain sign-in and points to the switch action", async () => {
    await h.service.signIn();
    await h.service.signOut();
    h.fake.subject = "user-456";
    await expect(h.service.signIn()).rejects.toMatchObject({
      kind: "sign-in-failed",
      message: expect.stringContaining("Use a different ChatGPT account"),
    });
    expect((await h.store.load()).registration?.subject).toBe("user-123");
  });

  it("revokes the session, registers afresh and replaces the saved account", async () => {
    await h.service.signIn();
    const firstRefresh = h.fake.currentRefreshToken;
    h.fake.subject = "user-456";
    h.fake.email = "second@example.com";
    h.fake.clientId = "oaiapp_second_client";

    const status = await h.service.signIn({ differentAccount: true });

    const revoked = new URLSearchParams(h.fake.requestsTo("/revoke")[0].body);
    expect(revoked.get("token")).toBe(firstRefresh);
    const params = new URL(h.authorizeUrls[1]).searchParams;
    expect(params.get("client_id")).toBe("dynamic_agent_client");
    expect(params.get("id_token_hint")).toBeNull();
    expect(params.get("login_hint")).toBeNull();
    expect(status).toMatchObject({ state: "signed-in", email: "second@example.com" });
    const saved = await h.store.load();
    expect(saved.registration).toMatchObject({ clientId: "oaiapp_second_client", subject: "user-456" });
    await h.service.signOut();
    h.fake.subject = "user-456";
    await expect(h.service.signIn()).resolves.toMatchObject({ email: "second@example.com" });
  });

  it("keeps the saved registration when the switch is declined", async () => {
    await h.service.signIn();
    h.browser.action = (url, fake) => fake.deny(url);
    await expect(h.service.signIn({ differentAccount: true })).rejects.toMatchObject({ kind: "declined" });
    const saved = await h.store.load();
    expect(saved.registration).toMatchObject({ clientId: "oaiapp_test_client", subject: "user-123" });
    expect(saved.credentials).toBeUndefined();
  });
});

describe("loopback listener", () => {
  it("binds 127.0.0.1 and answers only /auth/callback", async () => {
    const listener = await startLoopbackListener();
    expect(listener.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    const base = listener.redirectUri.replace("/auth/callback", "");
    expect((await fetch(`${base}/callback?code=x`)).status).toBe(404);
    await fetch(`${listener.redirectUri}?code=abc&state=s`);
    expect((await listener.callback).get("code")).toBe("abc");
    listener.close();
  });
});

describe("credential store", () => {
  it("creates the host id once under concurrent first reads", async () => {
    const store = new CredentialStore(`${h.storePath}.fresh`);
    const states = await Promise.all([store.load(), store.load(), store.load()]);
    expect(new Set(states.map((s) => s.hostId)).size).toBe(1);
  });
});

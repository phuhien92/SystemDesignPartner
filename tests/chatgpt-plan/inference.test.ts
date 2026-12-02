import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeHarness, type Harness } from "./harness";

// Intent: SYST-16 request-shape, refresh, error and sign-out rules (docs: Models and inference,
// Errors and recovery, Accounts and sessions).
let h: Harness;
beforeEach(async () => {
  h = await makeHarness();
  await h.service.signIn();
});
afterEach(async () => {
  await h.cleanup();
});

const turn = {
  model: "gpt-test-fast",
  instructions: "You are a system design interviewer.",
  input: [
    { role: "user" as const, content: "How many users?" },
    { role: "assistant" as const, content: "About 100 million." },
    { role: "user" as const, content: "Read heavy?" },
  ],
};

describe("responses request", () => {
  it("sends instructions, full history, store false and stream true and nothing unsupported", async () => {
    const text = await h.service.runTurn(turn);
    expect(text).toBe("Around 100 million monthly users.");

    const request = h.fake.requestsTo("/v1/responses")[0];
    expect(request.headers.authorization).toBe("Bearer access-1");
    expect(JSON.parse(request.body)).toEqual({
      model: "gpt-test-fast",
      instructions: "You are a system design interviewer.",
      input: turn.input,
      store: false,
      stream: true,
    });
  });

  it("lists only models meant for display", async () => {
    expect(await h.service.listModels()).toEqual([{ slug: "gpt-test-fast", displayName: "GPT Test Fast" }]);
    expect(h.fake.requestsTo("/v1/models")[0].headers.authorization).toBe("Bearer access-1");
  });
});

describe("refresh", () => {
  it("refreshes once for simultaneous requests and keeps the rotated tokens", async () => {
    h.clock.nowMs += 3_590_000;
    await Promise.all([h.service.runTurn(turn), h.service.runTurn(turn), h.service.listModels()]);

    const refreshes = h.fake
      .requestsTo("/token")
      .filter((r) => new URLSearchParams(r.body).get("grant_type") === "refresh_token");
    expect(refreshes).toHaveLength(1);
    const form = new URLSearchParams(refreshes[0].body);
    expect(form.get("client_id")).toBe("oaiapp_test_client");
    expect(form.get("resource")).toBe(h.fake.endpoints.apiBase);
    expect(form.get("scope")).toBeNull();
    expect((await h.store.load()).credentials?.refresh_token).toBe(h.fake.currentRefreshToken);
  });

  it("asks for a new sign-in and clears tokens when the refresh token is dead", async () => {
    h.clock.nowMs += 3_600_000;
    h.fake.behavior.refreshError = "refresh_token_expired";
    await expect(h.service.runTurn(turn)).rejects.toMatchObject({ kind: "auth" });
    const state = await h.store.load();
    expect(state.credentials).toBeUndefined();
    expect(state.registration?.clientId).toBe("oaiapp_test_client");
  });
});

describe("refusals never fall back", () => {
  const failures: Array<[string, number, unknown, string]> = [
    ["not eligible", 403, { error: { code: "subscription_sharing_user_not_eligible" } }, "not-eligible"],
    ["usage limit", 429, { error: { code: "subscription_sharing_usage_limit_exceeded" } }, "usage-limit"],
    ["policy or region", 403, { detail: "region not permitted" }, "forbidden"],
    ["unsupported capability", 400, { error: { code: "subscription_sharing_unsupported_capability", param: "tools" } }, "invalid-request"],
    ["rejected identity", 401, { detail: "bad token" }, "auth"],
  ];

  it.each(failures)("maps %s to a specific error and sends one request", async (_name, status, body, kind) => {
    h.fake.behavior.responsesStatus = status;
    h.fake.behavior.responsesBody = body;
    await expect(h.service.runTurn(turn)).rejects.toMatchObject({ kind, status, requestId: "req_test" });
    expect(h.fake.requestsTo("/v1/responses")).toHaveLength(1);
    expect((await h.store.load()).credentials).toBeDefined();
  });

  it("retries a 503 a bounded number of times and keeps credentials", async () => {
    h.fake.behavior.responsesStatus = 503;
    await expect(h.service.runTurn(turn)).rejects.toMatchObject({ kind: "temporary" });
    expect(h.fake.requestsTo("/v1/responses")).toHaveLength(3);
    expect((await h.store.load()).credentials).toBeDefined();
  });

  it("succeeds when a 503 clears within the retry bound", async () => {
    h.fake.behavior.responsesQueue = [503];
    expect(await h.service.runTurn(turn)).toBe("Around 100 million monthly users.");
  });

  it("reports a usage limit that arrives after streaming began", async () => {
    h.fake.behavior.responsesEvents = [
      { type: "response.output_text.delta", delta: "Partial" },
      { type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } },
    ];
    await expect(h.service.runTurn(turn)).rejects.toMatchObject({ kind: "usage-limit" });
  });

  it("does not accept a stream that ends without response.completed", async () => {
    h.fake.behavior.responsesEvents = [{ type: "response.output_text.delta", delta: "Cut off" }];
    await expect(h.service.runTurn(turn)).rejects.toMatchObject({ kind: "incomplete" });
  });

  it("ends a stream that stalls instead of waiting forever", async () => {
    h.fake.behavior.responsesStall = true;
    h.fake.behavior.responsesEvents = [{ type: "response.output_text.delta", delta: "Partial" }];
    await expect(h.service.runTurn(turn)).rejects.toMatchObject({ kind: "incomplete" });
  }, 10_000);

  it("does not accept an incomplete response", async () => {
    h.fake.behavior.responsesEvents = [
      { type: "response.output_text.delta", delta: "Part" },
      { type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } },
    ];
    await expect(h.service.runTurn(turn)).rejects.toMatchObject({ kind: "incomplete" });
  });
});

describe("sign-out", () => {
  it("revokes the refresh token with the issued client and clears local tokens", async () => {
    const refreshToken = h.fake.currentRefreshToken;
    expect(await h.service.signOut()).toEqual({ revoked: true });

    const form = new URLSearchParams(h.fake.requestsTo("/revoke")[0].body);
    expect(form.get("token")).toBe(refreshToken);
    expect(form.get("token_type_hint")).toBe("refresh_token");
    expect(form.get("client_id")).toBe("oaiapp_test_client");
    const state = await h.store.load();
    expect(state.credentials).toBeUndefined();
    expect(state.registration?.clientId).toBe("oaiapp_test_client");
    expect((await h.service.status()).state).toBe("signed-out");
  });

  it("clears tokens and says so when revocation could not be confirmed", async () => {
    h.fake.behavior.revokeStatus = 500;
    expect(await h.service.signOut()).toEqual({ revoked: false });
    expect(h.fake.requestsTo("/revoke")).toHaveLength(3);
    expect((await h.store.load()).credentials).toBeUndefined();
  });

  it("stays signed out when a refresh was already in flight", async () => {
    h.clock.nowMs += 3_600_000;
    h.fake.behavior.tokenDelayMs = 200;
    const turnResult = h.service.runTurn(turn).catch((error) => error);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const signOut = await h.service.signOut();
    await turnResult;

    expect(signOut).toEqual({ revoked: true });
    expect((await h.store.load()).credentials).toBeUndefined();
    expect(new URLSearchParams(h.fake.requestsTo("/revoke")[0].body).get("token")).toBe(
      h.fake.currentRefreshToken,
    );
  });

  it("refuses inference after sign-out", async () => {
    await h.service.signOut();
    await expect(h.service.runTurn(turn)).rejects.toMatchObject({ kind: "not-signed-in" });
    expect(h.fake.requestsTo("/v1/responses")).toHaveLength(0);
  });
});

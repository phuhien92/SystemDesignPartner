import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CredentialStore } from "../../electron/chatgptPlan/credentialStore";
import { startLoopbackListener } from "../../electron/chatgptPlan/loopback";
import { ChatgptPlanService } from "../../electron/chatgptPlan/service";
import { FakeOpenAi } from "./fakeOpenAi";

export type Harness = {
  fake: FakeOpenAi;
  service: ChatgptPlanService;
  store: CredentialStore;
  storePath: string;
  authorizeUrls: string[];
  clock: { nowMs: number };
  /** What the stand-in browser does with the next authorize URL. */
  browser: { action: (url: string, fake: FakeOpenAi) => Promise<void> };
  cleanup: () => Promise<void>;
};

export async function makeHarness(): Promise<Harness> {
  const fake = new FakeOpenAi();
  await fake.start();
  const dir = await mkdtemp(path.join(tmpdir(), "chatgpt-plan-test-"));
  const storePath = path.join(dir, "chatgpt-plan.json");
  const store = new CredentialStore(storePath);
  const authorizeUrls: string[] = [];
  const clock = { nowMs: Date.now() };
  const browser: Harness["browser"] = { action: (url, openAi) => openAi.approve(url) };

  const service = new ChatgptPlanService({
    store,
    endpoints: fake.endpoints,
    fetch: (input, init) => fetch(input, init),
    startLoopback: startLoopbackListener,
    openExternal: async (url) => {
      authorizeUrls.push(url);
      await browser.action(url, fake);
    },
    now: () => clock.nowMs,
    sleep: async () => undefined,
    signInTimeoutMs: 400,
    requestTimeoutMs: 1500,
  });

  return {
    fake,
    service,
    store,
    storePath,
    authorizeUrls,
    clock,
    browser,
    cleanup: async () => {
      await fake.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

import { app, ipcMain, shell } from "electron";
import path from "node:path";
import {
  MANAGE_USAGE_URL,
  type ChatgptPlanResult,
  type ChatgptPlanTurn,
} from "../../src/entities/chatgpt-plan/model/types";
import { openAiEndpoints } from "./constants";
import { CredentialStore } from "./credentialStore";
import { toFailure } from "./errors";
import { startLoopbackListener } from "./loopback";
import { ChatgptPlanService } from "./service";

async function guarded<T>(work: () => Promise<T>): Promise<ChatgptPlanResult<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, error: toFailure(error) };
  }
}

export function registerChatgptPlanHandlers(): void {
  const service = new ChatgptPlanService({
    store: new CredentialStore(path.join(app.getPath("userData"), "chatgpt-plan.json")),
    endpoints: openAiEndpoints,
    fetch: (input, init) => fetch(input, init),
    startLoopback: startLoopbackListener,
    openExternal: (url) => shell.openExternal(url),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });

  ipcMain.handle("chatgpt-plan:status", () => guarded(() => service.status()));
  ipcMain.handle("chatgpt-plan:sign-in", (_event, differentAccount?: boolean) =>
    guarded(() => service.signIn({ differentAccount: differentAccount === true })),
  );
  ipcMain.handle("chatgpt-plan:cancel-sign-in", () => service.cancelSignIn());
  ipcMain.handle("chatgpt-plan:sign-out", () => guarded(() => service.signOut()));
  ipcMain.handle("chatgpt-plan:acknowledge-notice", () => service.acknowledgeNotice());
  ipcMain.handle("chatgpt-plan:list-models", () => guarded(() => service.listModels()));
  ipcMain.handle("chatgpt-plan:chat", (_event, turn: ChatgptPlanTurn) =>
    guarded(() => service.runTurn(turn)),
  );
  // The renderer cannot pick the URL, so a compromised page cannot use this to open anything else.
  ipcMain.handle("chatgpt-plan:open-manage-usage", () => shell.openExternal(MANAGE_USAGE_URL));
}

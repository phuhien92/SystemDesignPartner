import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { AGENT_NAME_HINT, CALLBACK_PATH } from "./constants";

export type LoopbackListener = {
  redirectUri: string;
  /** Resolves with the callback's query string; rejects if the listener is closed first. */
  callback: Promise<URLSearchParams>;
  close: () => void;
};

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>Signed in</title>
<body style="font-family:system-ui;padding:3rem;text-align:center">
<h1>You can close this tab</h1><p>Return to ${AGENT_NAME_HINT} to continue.</p></body>`;

// Binds 127.0.0.1 (never "localhost") because OpenAI matches the redirect URI
// exactly and only the port may vary between attempts.
export function startLoopbackListener(): Promise<LoopbackListener> {
  return new Promise((resolveListener, rejectListener) => {
    let settle: { resolve: (p: URLSearchParams) => void; reject: (e: Error) => void };
    const callback = new Promise<URLSearchParams>((resolve, reject) => {
      settle = { resolve, reject };
    });
    callback.catch(() => undefined);

    const server: Server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method !== "GET" || url.pathname !== CALLBACK_PATH) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(DONE_PAGE);
      settle.resolve(url.searchParams);
      server.close();
    });

    server.once("error", rejectListener);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolveListener({
        redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`,
        callback,
        close: () => {
          settle.reject(new Error("listener closed"));
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

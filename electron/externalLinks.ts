import type { WebContents } from "electron";
import { webAddress } from "../src/shared/lib/links/webAddress";

/**
 * A link that asks for a new window (target="_blank") opens in the system browser when it is a web page. Every such
 * request is denied in the app, so an outside page never loads in an app window; other schemes open nothing.
 */
export function openLinksInBrowser(
  contents: Pick<WebContents, "setWindowOpenHandler">,
  openExternal: (url: string) => Promise<void>,
): void {
  contents.setWindowOpenHandler(({ url }) => {
    const address = webAddress(url);
    if (address) {
      openExternal(address).catch((err: unknown) => console.error("Could not open the link in the browser:", err));
    }
    return { action: "deny" };
  });
}

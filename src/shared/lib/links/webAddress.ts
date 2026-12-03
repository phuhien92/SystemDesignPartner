/**
 * The address as a web page URL, or undefined for anything else: file:, javascript:, a custom scheme, or text that is
 * not a URL. Only a web page may leave the app for the system browser.
 */
export function webAddress(text: string): string | undefined {
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

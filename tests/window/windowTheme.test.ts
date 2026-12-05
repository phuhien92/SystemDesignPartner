// Intent source: SYST-150 (captain's ask: "why the app does not expand all the screen but show the black bottom") —
// the BrowserWindow native background matches the page's light and dark theme backgrounds at startup and on theme changes.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyWindowTheme,
  startupWindowBackgroundColor,
  windowBackgroundColor,
} from "../../electron/windowTheme";

function hslToSrgbHex(hslTriplet: string): string {
  const match = hslTriplet.trim().match(/^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%$/);
  if (!match) throw new Error(`Unexpected --background value: ${hslTriplet}`);
  const h = Number(match[1]);
  const s = Number(match[2]) / 100;
  const l = Number(match[3]) / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

async function readThemeBackgroundsFromStylesheet(): Promise<{ dark: string; light: string }> {
  const css = await readFile(path.resolve(__dirname, "../../src/styles.css"), "utf8");
  const darkBlock = css.match(/:root\s*\{([^}]+)\}/)?.[1] ?? "";
  const lightBlock = css.match(/:root\[data-theme="light"\]\s*\{([^}]+)\}/)?.[1] ?? "";
  const darkToken = darkBlock.match(/--background:\s*([^;]+);/)?.[1];
  const lightToken = lightBlock.match(/--background:\s*([^;]+);/)?.[1];
  if (!darkToken || !lightToken) throw new Error("Missing --background token in src/styles.css");
  return { dark: hslToSrgbHex(darkToken), light: hslToSrgbHex(lightToken) };
}

describe("window theme background color", () => {
  const tempDirs: string[] = [];

  async function makeCanvasesDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sdp-window-theme-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("maps light and dark themes to the exact sRGB hex of src/styles.css --background and defaults unknown values to light", async () => {
    const stylesheet = await readThemeBackgroundsFromStylesheet();
    expect(stylesheet).toEqual({ light: "#f3f3f7", dark: "#121212" });
    expect(windowBackgroundColor("light")).toBe(stylesheet.light);
    expect(windowBackgroundColor("dark")).toBe(stylesheet.dark);
    expect(windowBackgroundColor(undefined)).toBe(stylesheet.light);
    expect(windowBackgroundColor("sepia")).toBe(stylesheet.light);
  });

  it("picks the startup window background from lastActiveId, falls back to the first canvas, and defaults to light on missing or invalid files", async () => {
    const emptyDir = await makeCanvasesDir();
    expect(await startupWindowBackgroundColor(emptyDir)).toBe("#f3f3f7");

    const dir = await makeCanvasesDir();
    const firstId = "11111111-1111-4111-8111-111111111111";
    const secondId = "22222222-2222-4222-8222-222222222222";
    await mkdir(path.join(dir, firstId), { recursive: true });
    await mkdir(path.join(dir, secondId), { recursive: true });
    await writeFile(
      path.join(dir, firstId, "canvas.excalidraw"),
      JSON.stringify({ type: "excalidraw", version: 2, source: "system-design-ai", elements: [], appState: { theme: "dark", viewBackgroundColor: "#ffffff" }, files: {} }),
      "utf8",
    );
    await writeFile(
      path.join(dir, secondId, "canvas.excalidraw"),
      JSON.stringify({ type: "excalidraw", version: 2, source: "system-design-ai", elements: [], appState: { theme: "light", viewBackgroundColor: "#ffffff" }, files: {} }),
      "utf8",
    );

    await writeFile(
      path.join(dir, "index.json"),
      JSON.stringify({
        lastActiveId: firstId,
        canvases: [
          { id: secondId, name: "URL shortener", createdAt: "2026-12-04T21:00:00.000Z", updatedAt: "2026-12-04T21:00:00.000Z" },
          { id: firstId, name: "News feed", createdAt: "2026-12-04T20:00:00.000Z", updatedAt: "2026-12-04T21:10:00.000Z" },
        ],
      }),
      "utf8",
    );
    expect(await startupWindowBackgroundColor(dir)).toBe("#121212");

    // Stale lastActiveId falls back to canvases[0], matching useCanvasProcess.boot().
    await writeFile(
      path.join(dir, "index.json"),
      JSON.stringify({
        lastActiveId: "deleted-canvas-id",
        canvases: [{ id: firstId, name: "News feed", createdAt: "2026-12-04T20:00:00.000Z", updatedAt: "2026-12-04T21:10:00.000Z" }],
      }),
      "utf8",
    );
    expect(await startupWindowBackgroundColor(dir)).toBe("#121212");

    await writeFile(
      path.join(dir, "index.json"),
      JSON.stringify({
        lastActiveId: "../outside",
        canvases: [{ id: "../outside", name: "Bad", createdAt: "2026-12-04T20:00:00.000Z", updatedAt: "2026-12-04T20:00:00.000Z" }],
      }),
      "utf8",
    );
    expect(await startupWindowBackgroundColor(dir)).toBe("#f3f3f7");

    await writeFile(path.join(dir, firstId, "canvas.excalidraw"), "{corrupt", "utf8");
    await writeFile(
      path.join(dir, "index.json"),
      JSON.stringify({
        lastActiveId: firstId,
        canvases: [{ id: firstId, name: "News feed", createdAt: "2026-12-04T20:00:00.000Z", updatedAt: "2026-12-04T21:10:00.000Z" }],
      }),
      "utf8",
    );
    expect(await startupWindowBackgroundColor(dir)).toBe("#f3f3f7");
  });

  it("updates a live BrowserWindow across theme switches and ignores missing or destroyed windows", () => {
    const applied: string[] = [];
    let destroyed = false;
    const win = {
      isDestroyed: () => destroyed,
      setBackgroundColor: (color: string) => {
        applied.push(color);
      },
    };

    applyWindowTheme(win, "dark");
    applyWindowTheme(win, "light");
    applyWindowTheme(win, "unexpected");
    destroyed = true;
    applyWindowTheme(win, "dark");
    applyWindowTheme(null, "dark");

    expect(applied).toEqual(["#121212", "#f3f3f7", "#f3f3f7"]);
  });
});

import { readFile } from "node:fs/promises";
import path from "node:path";
import { normalizeCanvasTheme, type CanvasTheme } from "../src/entities/canvas/model/types";

// BrowserWindow.setBackgroundColor takes sRGB hex; :root[data-theme="light"] is hsl(240 20% 96%) = sRGB #f3f3f7
// and :root is hsl(0 0% 7%) = sRGB #121212, so macOS color-manages the native window fill to the exact page pixel.
export const WINDOW_BACKGROUND_BY_THEME: Record<CanvasTheme, string> = {
  light: "#f3f3f7",
  dark: "#121212",
};

export function windowBackgroundColor(theme: unknown): string {
  return WINDOW_BACKGROUND_BY_THEME[normalizeCanvasTheme(theme)];
}

export async function startupWindowBackgroundColor(canvasesDir: string): Promise<string> {
  try {
    const rawIndex = await readFile(path.join(canvasesDir, "index.json"), "utf8");
    const index = JSON.parse(rawIndex) as {
      lastActiveId?: unknown;
      canvases?: Array<{ id?: unknown }>;
    };
    const canvases = Array.isArray(index.canvases) ? index.canvases : [];
    const activeId =
      typeof index.lastActiveId === "string" && canvases.some((c) => c?.id === index.lastActiveId)
        ? index.lastActiveId
        : typeof canvases[0]?.id === "string"
          ? canvases[0].id
          : undefined;
    if (!activeId) return WINDOW_BACKGROUND_BY_THEME.light;
    const root = path.resolve(canvasesDir);
    const resolved = path.resolve(root, activeId, "canvas.excalidraw");
    if (!resolved.startsWith(root + path.sep)) {
      return WINDOW_BACKGROUND_BY_THEME.light;
    }
    const rawCanvas = await readFile(resolved, "utf8");
    const canvas = JSON.parse(rawCanvas) as { appState?: { theme?: unknown } };
    return windowBackgroundColor(canvas.appState?.theme);
  } catch {
    return WINDOW_BACKGROUND_BY_THEME.light;
  }
}

export type ThemeableWindow = {
  isDestroyed(): boolean;
  setBackgroundColor(backgroundColor: string): void;
};

export function applyWindowTheme(win: ThemeableWindow | null | undefined, theme: unknown): void {
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(windowBackgroundColor(theme));
}

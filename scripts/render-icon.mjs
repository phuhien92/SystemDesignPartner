// Renders the desktop app icon from the logo master with Electron's own Chromium, so the icon is
// exactly what a browser draws for docs/logo.svg (gradients, glow and glass included).
// Run: electron scripts/render-icon.mjs [master.svg] [out-dir]   (pnpm run icon)
// Writes <out-dir>/icon.png and <out-dir>/icon-source.png: 1024 x 1024, the 32-unit mark centred in a
// 40-unit frame so the icon keeps transparent padding on every platform.
import { app, BrowserWindow } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SIZE = 1024;
const MARK = (SIZE * 32) / 40;
// Electron puts its own switches before the script path, so read the arguments that follow it.
const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith("render-icon.mjs")) + 1);
const master = resolve(args[0] ?? "docs/logo.svg");
const outDir = resolve(args[1] ?? "build");

// One CSS pixel = one image pixel, whatever the screen's scale.
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.disableHardwareAcceleration();

function fail(error) {
  console.error(error instanceof Error ? error.message : error);
  app.exit(1);
}

app.whenReady().then(async () => {
  const svg = readFileSync(master);
  const page =
    `<!doctype html><html><body style="margin:0;background:transparent;display:grid;place-items:center;width:${SIZE}px;height:${SIZE}px">` +
    `<img id="mark" width="${MARK}" height="${MARK}" src="data:image/svg+xml;base64,${svg.toString("base64")}"></body></html>`;

  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    webPreferences: { offscreen: true },
  });

  await win.loadURL(`data:text/html;base64,${Buffer.from(page).toString("base64")}`);
  const ok = await win.webContents.executeJavaScript(
    `(() => { const m = document.getElementById("mark"); return m.decode().then(() => m.naturalWidth > 0, () => false); })()`,
  );
  if (!ok) throw new Error(`Chromium could not draw ${master}`);

  // Let the decoded image reach the screen (two animation frames), then capture the page.
  await win.webContents.executeJavaScript("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
  const image = await win.webContents.capturePage();
  const size = image.getSize();
  const png = (size.width === SIZE && size.height === SIZE ? image : image.resize({ width: SIZE, height: SIZE })).toPNG();

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "icon.png"), png);
  writeFileSync(join(outDir, "icon-source.png"), png);
  console.log(`Wrote ${join(outDir, "icon.png")} and ${join(outDir, "icon-source.png")}`);
  app.exit(0);
}).catch(fail);

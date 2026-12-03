// The app icon must be the logo master as Chromium draws it: 1024 px square, transparent padding around the
// tile, the tile's own colours inside, and a clear failure when the master cannot be drawn.
// The installer must never leave the Mac without a working app when its copy fails.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { inflateSync } from "node:zlib";

const RENDER = resolve("scripts/render-icon.mjs");
const INSTALL = resolve("scripts/install-mac.sh");
const ELECTRON = createRequire(import.meta.url)("electron") as string;

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "icon-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Electron needs a display. On Linux without one, run it under xvfb-run when that exists; otherwise skip.
const headlessLinux = process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const hasXvfb = spawnSync("sh", ["-c", "command -v xvfb-run"]).status === 0;
const display = { skip: headlessLinux && !hasXvfb && "needs a display or xvfb-run to start Electron" };

function render(t: TestContext, master?: string) {
  const dir = scratch(t);
  const args = [RENDER];
  if (master !== undefined) {
    writeFileSync(join(dir, "logo.svg"), master);
    args.push(join(dir, "logo.svg"), join(dir, "build"));
  } else {
    args.push(resolve("docs/logo.svg"), join(dir, "build"));
  }
  // Chromium's sandbox refuses to start as root, which is how containers usually run.
  // Chromium's sandbox refuses root, and on CI runners (Ubuntu 24.04 blocks unprivileged user namespaces,
  // and the installed chrome-sandbox helper is not setuid) it cannot start. The test only draws a local SVG.
  if (process.getuid?.() === 0 || (process.env.CI && process.platform === "linux")) args.unshift("--no-sandbox");
  const [cmd, all] = headlessLinux ? ["xvfb-run", ["-a", ELECTRON, ...args]] : [ELECTRON, args];
  const result = spawnSync(cmd, all, { encoding: "utf8", timeout: 60_000 });
  return { ...result, dir };
}

// A small PNG reader: 8-bit RGBA, non-interlaced, with the five standard row filters (Chromium uses them all).
function readPng(file: string) {
  const png = readFileSync(file);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(png[24], 8, "bit depth");
  assert.equal(png[25], 6, "colour type RGBA");
  assert.equal(png[28], 0, "not interlaced");
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= 4 ? out[y * stride + x - 4] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? out[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const pred = [0, a, b, (a + b) >> 1, paeth][filter];
      assert.ok(pred !== undefined, `unknown PNG filter ${filter}`);
      out[y * stride + x] = (v + pred) & 0xff;
    }
  }
  return { width, height, at: (x: number, y: number) => [...out.subarray(y * stride + x * 4, y * stride + x * 4 + 4)] };
}

const closeTo = (actual: number[], want: number[], tolerance: number, what: string) =>
  assert.ok(actual.every((c, i) => Math.abs(c - want[i]) <= tolerance), `${what}: got ${actual}, want ${want} within ${tolerance}`);

test("the icon is docs/logo.svg drawn at 1024 px with transparent padding", display, (t) => {
  const r = render(t);
  assert.equal(r.status, 0, r.stderr);
  const icon = readPng(join(r.dir, "build", "icon.png"));
  assert.equal(icon.width, 1024);
  assert.equal(icon.height, 1024);
  // The 32-unit mark fills 819.2 px, centred: 102.4 px of padding on every side.
  for (const [x, y] of [[4, 4], [1019, 4], [4, 1019], [1019, 1019], [512, 60], [60, 512]]) {
    assert.equal(icon.at(x, y)[3], 0, `padding at (${x},${y}) should be transparent`);
  }
  assert.equal(icon.at(512, 512)[3], 255, "the centre of the tile is opaque");
  assert.deepEqual(readFileSync(join(r.dir, "build", "icon-source.png")), readFileSync(join(r.dir, "build", "icon.png")));
});

test("the icon keeps the master's own colours", display, (t) => {
  const tile = (fill: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7.2" fill="${fill}"/>` +
    `<rect x="12" y="12" width="8" height="8" fill="#F4F8F7"/></svg>`;
  const r = render(t, tile("#1B3A36"));
  assert.equal(r.status, 0, r.stderr);
  const icon = readPng(join(r.dir, "build", "icon.png"));
  closeTo(icon.at(300, 300), [0x1b, 0x3a, 0x36, 255], 1, "tile");
  closeTo(icon.at(512, 512), [0xf4, 0xf8, 0xf7, 255], 1, "paper square");
});

test("a master Chromium cannot draw fails instead of writing a blank icon", display, (t) => {
  const r = render(t, "<svg this is not svg");
  assert.notEqual(r.status, 0, "should have exited with an error");
  // xvfb-run passes the app's stderr through on stdout, so look at both.
  const output = r.stdout + r.stderr;
  assert.ok(output.includes("could not draw"), output.slice(-300));
  assert.equal(existsSync(join(r.dir, "build", "icon.png")), false);
});

// The installer is a POSIX shell script for macOS; native Windows has no sh to run it.
const posix = { skip: process.platform === "win32" && "needs a POSIX shell" };

function install(t: TestContext, newApp: "good" | "missing", failMoves: "none" | "final" | "final and restore" | "interrupted" = "none") {
  const dir = scratch(t);
  const apps = join(dir, "Applications");
  for (const name of ["SystemDesign.ai.app", "SystemDesignPartner.app"]) {
    mkdirSync(join(apps, name), { recursive: true });
    writeFileSync(join(apps, name, "version"), "old");
  }
  const src = join(dir, "release", "SystemDesignPartner.app");
  if (newApp === "good") {
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, "version"), "new");
  }
  // A stand-in mv that refuses the final move of the new bundle into place and, when asked, the restore too,
  // or that terminates the installer at the moment of that move.
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "mv"),
    `#!/bin/sh\ncase "$1" in */new.app) ${failMoves === "interrupted" ? "kill -TERM $PPID; exit 0" : "exit 1"} ;; */old.app) ${failMoves === "final and restore" ? "exit 1" : ":"} ;; esac\nexec /bin/mv "$@"\n`,
    { mode: 0o755 },
  );
  const env = failMoves !== "none" ? { ...process.env, PATH: `${bin}:${process.env.PATH}` } : process.env;
  const result = spawnSync("sh", [INSTALL, src, apps], { encoding: "utf8", env });
  return { ...result, apps };
}

const leftovers = (apps: string) => readdirSync(apps).filter((name) => name.startsWith("."));

test("installing replaces the current app and removes the legacy SystemDesign.ai app", posix, (t) => {
  const r = install(t, "good");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(r.apps, "SystemDesignPartner.app", "version"), "utf8"), "new");
  assert.equal(existsSync(join(r.apps, "SystemDesign.ai.app")), false);
  assert.deepEqual(leftovers(r.apps), []);
});

test("a failed copy leaves both installed apps in place", posix, (t) => {
  const r = install(t, "missing");
  assert.notEqual(r.status, 0);
  assert.equal(readFileSync(join(r.apps, "SystemDesignPartner.app", "version"), "utf8"), "old");
  assert.equal(readFileSync(join(r.apps, "SystemDesign.ai.app", "version"), "utf8"), "old");
  assert.deepEqual(leftovers(r.apps), []);
});

test("a failed final move puts the current app back and keeps the legacy app", posix, (t) => {
  const r = install(t, "good", "final");
  assert.notEqual(r.status, 0);
  assert.equal(readFileSync(join(r.apps, "SystemDesignPartner.app", "version"), "utf8"), "old");
  assert.equal(readFileSync(join(r.apps, "SystemDesign.ai.app", "version"), "utf8"), "old");
  assert.deepEqual(leftovers(r.apps), []);
});

test("when the restore also fails, the set-aside app is kept and its location is printed", posix, (t) => {
  const r = install(t, "good", "final and restore");
  assert.notEqual(r.status, 0);
  const [kept] = leftovers(r.apps);
  assert.ok(kept, "the install folder holding the backup should remain");
  assert.equal(readFileSync(join(r.apps, kept, "old.app", "version"), "utf8"), "old");
  assert.ok(r.stderr.includes(join(r.apps, kept, "old.app")), r.stderr);
});

test("an interruption after the current app is set aside keeps it and prints its location", posix, (t) => {
  const r = install(t, "good", "interrupted");
  assert.notEqual(r.status, 0);
  const [kept] = leftovers(r.apps);
  assert.ok(kept, "the install folder holding the backup should remain");
  assert.equal(readFileSync(join(r.apps, kept, "old.app", "version"), "utf8"), "old");
  assert.equal(existsSync(join(r.apps, "SystemDesignPartner.app")), false);
  assert.ok(r.stderr.includes(join(r.apps, kept, "old.app")), r.stderr);
});

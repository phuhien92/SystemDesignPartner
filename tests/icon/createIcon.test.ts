// The icon maker must draw docs/logo.svg exactly as a browser does, and refuse any SVG feature it cannot
// draw that way. Expected pixels are worked out from the gradient geometry, not read from the script.
// The installer must never leave the Mac without a working app when its copy fails.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { inflateSync } from "node:zlib";

const SCRIPT = resolve("scripts/create-icon.py");
const INSTALL = resolve("scripts/install-mac.sh");

function svg(inner: string, rootAttrs = ""): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"${rootAttrs}>${inner}</svg>`;
}

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "icon-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(t: TestContext, master?: string) {
  const dir = scratch(t);
  const args = ["-I", SCRIPT];
  if (master !== undefined) {
    const file = join(dir, "logo.svg");
    writeFileSync(file, master);
    args.push(file);
  }
  const result = spawnSync("python3", args, { cwd: dir, encoding: "utf8" });
  return { ...result, dir };
}

function pixel(dir: string, x: number, y: number): number[] {
  const png = readFileSync(join(dir, "build", "icon.png"));
  const width = png.readUInt32BE(16);
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const row = 1 + width * 4;
  const i = y * row + 1 + x * 4;
  return [raw[i], raw[i + 1], raw[i + 2], raw[i + 3]];
}

// Logo unit u maps to icon pixel (u + 4) * 1024 / 40.
const at = (u: number) => Math.round((u + 4) * 25.6);

const closeTo = (actual: number[], want: number[], what: string) =>
  assert.ok(actual.every((c, i) => Math.abs(c - want[i]) <= 1), `${what}: got ${actual}, want ${want}`);

const ramp = (x1: number, y1: number, x2: number, y2: number, from = "#000000", to = "#ffffff") =>
  `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">` +
  `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>`;

test("the default input, docs/logo.svg, draws a tile with transparent corners", (t) => {
  const r = run(t);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(pixel(r.dir, at(16), at(16))[3], 255);
  assert.equal(pixel(r.dir, 2, 2)[3], 0);
});

test("a fill gradient is sampled by position in logo units", (t) => {
  const r = run(t, svg(ramp(0, 0, 32, 0) + `<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#g)"/>`));
  assert.equal(r.status, 0, r.stderr);
  // Channel = 255 * u / 32 at x = u: 8 -> 63.75, 16 -> 127.5, 24 -> 191.25, interpolated in sRGB.
  for (const [u, want] of [[8, 64], [16, 128], [24, 191]]) closeTo(pixel(r.dir, at(u), at(16)), [want, want, want, 255], `u=${u}`);
});

test("a diagonal gradient varies along both axes", (t) => {
  const r = run(t, svg(ramp(0, 0, 32, 32) + `<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#g)"/>`));
  assert.equal(r.status, 0, r.stderr);
  // t = (u + v) / 64: (8,8) -> 64, (24,8) and (8,24) -> 128, (24,24) -> 192.
  for (const [u, v, want] of [[8, 8, 64], [24, 8, 128], [8, 24, 128], [24, 24, 192]]) {
    closeTo(pixel(r.dir, at(u), at(v)), [want, want, want, 255], `(${u},${v})`);
  }
});

test("a gradient pads beyond its vector and starts at its first offset", (t) => {
  const defs =
    `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="8" y1="0" x2="24" y2="0">` +
    `<stop offset="0.5" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs>`;
  const r = run(t, svg(defs + `<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#g)"/>`));
  assert.equal(r.status, 0, r.stderr);
  closeTo(pixel(r.dir, at(4), at(16)), [255, 0, 0, 255], "before the first stop");
  closeTo(pixel(r.dir, at(28), at(16)), [0, 0, 255, 255], "past the vector");
  // x = 18 -> t = 0.625, a quarter of the way from the 0.5 stop to the 1.0 stop.
  closeTo(pixel(r.dir, at(18), at(16)), [191, 0, 64, 255], "between stops");
});

test("a rounded-rectangle stroke takes the gradient, and the fill keeps its own colour", (t) => {
  const r = run(
    t,
    svg(ramp(0, 0, 32, 0) + `<rect x="4" y="4" width="24" height="24" rx="0" fill="#ff0000" stroke="url(#g)" stroke-width="4"/>`),
  );
  assert.equal(r.status, 0, r.stderr);
  // The stroke straddles the edge: x 2..6 on the left, 26..30 on the right, y 2..6 along the top.
  closeTo(pixel(r.dir, at(4), at(16)), [32, 32, 32, 255], "left band, x=4");
  closeTo(pixel(r.dir, at(28), at(16)), [223, 223, 223, 255], "right band, x=28");
  closeTo(pixel(r.dir, at(8), at(4)), [64, 64, 64, 255], "top band, x=8");
  closeTo(pixel(r.dir, at(16), at(16)), [255, 0, 0, 255], "fill");
});

test("a path stroke takes the gradient along both axes", (t) => {
  const across = run(t, svg(ramp(0, 0, 32, 0) + `<path d="M4 16h24" fill="none" stroke="url(#g)" stroke-width="4" stroke-linecap="round"/>`));
  assert.equal(across.status, 0, across.stderr);
  closeTo(pixel(across.dir, at(8), at(16)), [64, 64, 64, 255], "x=8");
  closeTo(pixel(across.dir, at(24), at(16)), [191, 191, 191, 255], "x=24");
  const down = run(t, svg(ramp(0, 0, 0, 32) + `<path d="M16 4v24" fill="none" stroke="url(#g)" stroke-width="4" stroke-linecap="round"/>`));
  assert.equal(down.status, 0, down.stderr);
  closeTo(pixel(down.dir, at(16), at(8)), [64, 64, 64, 255], "y=8");
  closeTo(pixel(down.dir, at(16), at(24)), [191, 191, 191, 255], "y=24");
});

const stops = (inner: string) =>
  `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="32" y2="0">${inner}</linearGradient></defs>`;
const use = `<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#g)"/>`;
const TWO = `<stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/>`;

const refusals: [string, string, string][] = [
  ["objectBoundingBox units", `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0">${TWO}</linearGradient></defs>${use}`, "userSpaceOnUse"],
  ["a gradientTransform", stops(TWO).replace(`y2="0"`, `y2="0" gradientTransform="rotate(45)"`) + use, "gradientTransform"],
  ["a spreadMethod", stops(TWO).replace(`y2="0"`, `y2="0" spreadMethod="reflect"`) + use, "spreadMethod"],
  ["percentage coordinates", stops(TWO).replace(`x1="0"`, `x1="0%"`) + use, "plain number"],
  ["stop-opacity", stops(`<stop offset="0" stop-color="#000" stop-opacity="0.5"/><stop offset="1" stop-color="#fff"/>`) + use, "stop-opacity"],
  ["a stop style attribute", stops(`<stop offset="0" style="stop-color:#000"/><stop offset="1" stop-color="#fff"/>`) + use, "style"],
  ["alpha hex colours", stops(`<stop offset="0" stop-color="#000000ff"/><stop offset="1" stop-color="#fff"/>`) + use, "unsupported color"],
  ["a single stop", stops(`<stop offset="0" stop-color="#000"/>`) + use, "two stops"],
  ["decreasing offsets", stops(`<stop offset="1" stop-color="#000"/><stop offset="0" stop-color="#fff"/>`) + use, "strictly increase"],
  ["equal offsets", stops(`<stop offset="0" stop-color="#000"/><stop offset="0.5" stop-color="#f00"/><stop offset="0.5" stop-color="#fff"/>`) + use, "strictly increase"],
  ["an unknown gradient reference", use.replace("#g", "#missing"), "unknown gradient"],
  ["a gradient inside a shape", `<rect x="0" y="0" width="32" height="32" fill="#fff"><linearGradient id="g"/></rect>`, "child elements"],
];

for (const [name, inner, message] of refusals) {
  test(`the icon maker refuses ${name} instead of drawing it differently`, (t) => {
    const r = run(t, svg(inner));
    assert.notEqual(r.status, 0, "should have exited with an error");
    assert.ok(r.stderr.includes(message), `stderr should mention ${message}: ${r.stderr.slice(-300)}`);
  });
}

test("the icon maker refuses inherited colour interpolation on the root", (t) => {
  const r = run(t, svg(ramp(0, 0, 32, 0) + use, ` color-interpolation="linearRGB"`));
  assert.notEqual(r.status, 0, "should have exited with an error");
  assert.ok(r.stderr.includes("color-interpolation"), r.stderr.slice(-300));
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

// Intent source: SYST-26 careful review of the logo and icon: the icon maker must draw exactly what a
// browser draws from docs/logo.svg, and must refuse any SVG feature it cannot draw that way.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { inflateSync } from "node:zlib";

const SCRIPT = resolve("scripts/create-icon.py");
const REPO_LOGO = resolve("docs/logo.svg");

function svg(inner: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${inner}</svg>`;
}

function run(master: string) {
  const dir = mkdtempSync(join(tmpdir(), "icon-"));
  const file = join(dir, "logo.svg");
  writeFileSync(file, master);
  const result = spawnSync("python3", ["-I", SCRIPT, file], { cwd: dir, encoding: "utf8" });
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

test("a userSpaceOnUse gradient is sampled by position in logo units", () => {
  const r = run(
    svg(
      `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="32" y2="0">` +
        `<stop offset="0" stop-color="#000000"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>` +
        `<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#g)"/>`,
    ),
  );
  assert.equal(r.status, 0, r.stderr);
  // Colour is 255 * u / 32 at x = u: 8 -> 63.75, 16 -> 127.5, 24 -> 191.25 (browsers interpolate in sRGB).
  for (const [u, want] of [[8, 64], [16, 128], [24, 191]]) {
    const [red, green, blue, alpha] = pixel(r.dir, at(u), at(16));
    assert.ok(Math.abs(red - want) <= 1 && red === green && green === blue, `u=${u}: ${red},${green},${blue}`);
    assert.equal(alpha, 255);
  }
});

test("a diagonal gradient varies along both axes", () => {
  const r = run(
    svg(
      `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="32" y2="32">` +
        `<stop offset="0" stop-color="#000000"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>` +
        `<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#g)"/>`,
    ),
  );
  assert.equal(r.status, 0, r.stderr);
  // t = (u + v) / 64: (8,8) -> 64, (24,8) -> 128, (8,24) -> 128, (24,24) -> 192.
  for (const [u, v, want] of [[8, 8, 64], [24, 8, 128], [8, 24, 128], [24, 24, 192]]) {
    const [red] = pixel(r.dir, at(u), at(v));
    assert.ok(Math.abs(red - want) <= 1, `(${u},${v}): ${red}`);
  }
});

test("gradient stops hold their colour beyond the vector (pad) and honour offsets", () => {
  const r = run(
    svg(
      `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="8" y1="0" x2="24" y2="0">` +
        `<stop offset="0.5" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs>` +
        `<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#g)"/>`,
    ),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(pixel(r.dir, at(4), at(16)), [255, 0, 0, 255]); // before the first stop
  assert.deepEqual(pixel(r.dir, at(28), at(16)), [0, 0, 255, 255]); // past the vector
  const [red, , blue] = pixel(r.dir, at(18), at(16)); // t = 0.625: a quarter of the way from red to blue
  assert.ok(Math.abs(red - 191) <= 1 && Math.abs(blue - 64) <= 1, `${red},${blue}`);
});

test("the repository logo draws", () => {
  const r = run(readFileSync(REPO_LOGO, "utf8"));
  assert.equal(r.status, 0, r.stderr);
  // Tile body #121640 clear of the edge stroke, and the white first node.
  assert.deepEqual(pixel(r.dir, at(16), at(28)), [0x12, 0x16, 0x40, 255]);
  assert.deepEqual(pixel(r.dir, at(10), at(11)), [255, 255, 255, 255]);
});

const gradient = (attrs: string, stops = `<stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/>`) =>
  svg(
    `<defs><linearGradient id="g" ${attrs}>${stops}</linearGradient></defs>` +
      `<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#g)"/>`,
  );
const USER = `gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="32" y2="0"`;

for (const [name, master, message] of [
  ["objectBoundingBox units", gradient(`x1="0" y1="0" x2="1" y2="0"`), "userSpaceOnUse"],
  ["a gradientTransform", gradient(`${USER} gradientTransform="rotate(45)"`), "gradientTransform"],
  ["a spreadMethod", gradient(`${USER} spreadMethod="reflect"`), "spreadMethod"],
  ["percentage coordinates", gradient(`gradientUnits="userSpaceOnUse" x1="0%" y1="0" x2="32" y2="0"`), "plain number"],
  ["stop-opacity", gradient(USER, `<stop offset="0" stop-color="#000" stop-opacity="0.5"/><stop offset="1" stop-color="#fff"/>`), "stop-opacity"],
  ["a stop style attribute", gradient(USER, `<stop offset="0" style="stop-color:#000"/><stop offset="1" stop-color="#fff"/>`), "style"],
  ["alpha hex colours", gradient(USER, `<stop offset="0" stop-color="#000000ff"/><stop offset="1" stop-color="#fff"/>`), "unsupported color"],
  ["a single stop", gradient(USER, `<stop offset="0" stop-color="#000"/>`), "two stops"],
  ["decreasing offsets", gradient(USER, `<stop offset="1" stop-color="#000"/><stop offset="0" stop-color="#fff"/>`), "not decrease"],
  ["an unknown gradient reference", svg(`<rect x="0" y="0" width="32" height="32" rx="0" fill="url(#missing)"/>`), "unknown gradient"],
  ["a gradient inside a shape", svg(`<rect x="0" y="0" width="32" height="32" fill="#fff"><linearGradient id="g"/></rect>`), "unsupported"],
] as const) {
  test(`the icon maker refuses ${name} instead of drawing it differently`, () => {
    const r = run(master);
    assert.notEqual(r.status, 0, "should have exited with an error");
    assert.ok(r.stderr.includes(message), `stderr should mention ${message}: ${r.stderr.slice(-300)}`);
  });
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";

// Plannotator keeps AGENTS.md small and its links live with a test like this; ours also checks the
// one fact that drifted before (the Electron version).
const root = new URL("../../", import.meta.url);
const agents = readFileSync(new URL("AGENTS.md", root), "utf8");

// A Windows checkout without symlink support writes CLAUDE.md as a one-line file instead.
test("CLAUDE.md is a symlink to AGENTS.md", { skip: process.platform === "win32" && "symlinks are optional on Windows" }, () => {
  const claude = new URL("CLAUDE.md", root);
  assert.ok(lstatSync(claude).isSymbolicLink(), "CLAUDE.md must be a symlink so the two files cannot drift");
  assert.equal(readlinkSync(claude), "AGENTS.md");
});

test("AGENTS.md stays under 12 KB", () => {
  assert.ok(Buffer.byteLength(agents) <= 12 * 1024, `AGENTS.md is ${Buffer.byteLength(agents)} bytes`);
});

test("every repo path AGENTS.md names in backticks exists", () => {
  const paths = [...agents.matchAll(/`((?:src|electron|docs|scripts|tests|\.github|\.unslop-anything)\/[^`*\s]+)`/g)].map((m) => m[1]);
  assert.ok(paths.length > 10, "expected AGENTS.md to name repo paths");
  const missing = paths.filter((p) => !existsSync(new URL(p, root)));
  assert.deepEqual(missing, [], `AGENTS.md names paths that do not exist: ${missing.join(", ")}`);
});

test("the Electron major version in AGENTS.md matches package.json", () => {
  const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
  const major = String(pkg.devDependencies?.electron ?? pkg.dependencies?.electron).match(/\d+/)?.[0];
  assert.match(agents, new RegExp(`\\bElectron ${major}\\b`), `AGENTS.md should say Electron ${major}`);
});

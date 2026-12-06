import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the approved Homebrew publisher renders the release version and both installer checksums", () => {
  const dir = mkdtempSync(join(tmpdir(), "homebrew-cask-"));
  const path = join(dir, "systemdesignpartner.rb");
  const arm = "4c27f7816bb9c6b1e4b7bd7f37ee2e92c369bba0d4ee4edff8e0aa3677cf2998";
  const intel = "e3ee298fd50675f09436e2cc7564bd8d02801a77b7f8f5bac1c59bcdd1be3941";
  try {
    execFileSync("python3", ["packaging/homebrew/render.py", "1.0.1", arm, intel, path]);
    const rendered = readFileSync(path, "utf8");
    assert.match(rendered, /version "1\.0\.1"/);
    assert.ok(rendered.includes(`sha256 arm:   "${arm}",`));
    assert.ok(rendered.includes(`intel: "${intel}"`));
    assert.notEqual(spawnSync("python3", ["packaging/homebrew/render.py", "v1.0.1", arm, intel, path]).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

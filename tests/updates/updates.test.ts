// Intent source: SYST-155 (captain: "the download new update process should be the same as this", the Infinitary
// update popover) — a GitHub release newer than the running copy is offered, with the step for how this copy was installed.
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHECK_EVERY_MS,
  createUpdateChecker,
  detectInstall,
  FIRST_CHECK_MS,
  isNewer,
  offerFrom,
  scheduleChecks,
} from "../../electron/updates";
import { checkedAgo, HOMEBREW_COMMAND, updateStep } from "../../src/features/updates/model/steps";
import type { UpdateStatus } from "../../src/entities/updates/model/types";

// The answer GitHub gave for releases/latest when v1.0.0 was the newest release.
const latest = async () => JSON.parse(await readFile(path.resolve(__dirname, "latestRelease.v1.0.0.json"), "utf8"));

describe("version order", () => {
  it("compares each part as a number, so 1.10.0 is newer than 1.9.0", () => {
    expect(isNewer("v1.10.0", "1.9.0")).toBe(true);
    expect(isNewer("1.9.0", "1.10.0")).toBe(false);
  });
  it("never offers the same version or a downgrade, and ignores a tag it cannot read", () => {
    expect(isNewer("v1.0.0", "1.0.0")).toBe(false);
    expect(isNewer("v1.0.0", "1.2.0")).toBe(false);
    expect(isNewer("nightly", "1.0.0")).toBe(false);
    expect(isNewer("v2.0.0-beta.1", "1.0.0")).toBe(false);
  });
});

describe("the offer in GitHub's answer", () => {
  it("offers 1.0.0 to a 0.9.0 copy with this Mac's disk image", async () => {
    expect(offerFrom(await latest(), "0.9.0", true)).toEqual({
      version: "1.0.0",
      releasePage: "https://github.com/phuhien92/SystemDesignPartner/releases/tag/v1.0.0",
      dmgUrl: "https://github.com/phuhien92/SystemDesignPartner/releases/download/v1.0.0/SystemDesignPartner-arm64.dmg",
    });
    expect(offerFrom(await latest(), "0.9.0", false)?.dmgUrl).toMatch(/SystemDesignPartner-x64\.dmg$/);
  });
  it("offers nothing to a copy that is current or newer", async () => {
    expect(offerFrom(await latest(), "1.0.0", true)).toBeNull();
    expect(offerFrom(await latest(), "1.0.1", true)).toBeNull();
  });
  it("offers nothing while the release lacks this Mac's disk image", async () => {
    const release = await latest();
    release.assets = release.assets.filter((asset: { name: string }) => !asset.name.includes("arm64"));
    expect(offerFrom(release, "0.9.0", true)).toBeNull();
    expect(offerFrom(release, "0.9.0", false)).not.toBeNull();
  });
});

describe("how this copy was installed", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });
  async function scratch(withCask: boolean) {
    dir = await mkdtemp(path.join(os.tmpdir(), "sdp-updates-"));
    const caskroom = path.join(dir, "Caskroom");
    if (withCask) await mkdir(path.join(caskroom, "systemdesignpartner"), { recursive: true });
    const applications = path.join(dir, "Applications");
    return { caskroomRoots: [caskroom], applicationsDirs: [applications], exe: path.join(applications, "SystemDesignPartner.app/Contents/MacOS/SystemDesignPartner") };
  }
  it("is Homebrew with a Caskroom record and the app in Applications", async () => {
    const { exe, ...placement } = await scratch(true);
    expect(detectInstall(exe, placement)).toBe("homebrew");
  });
  it("is downloaded without a Caskroom record", async () => {
    const { exe, ...placement } = await scratch(false);
    expect(detectInstall(exe, placement)).toBe("downloaded");
  });
  it("is downloaded when the running app is not the one in Applications", async () => {
    const { ...placement } = await scratch(true);
    expect(detectInstall("/Users/someone/build/SystemDesignPartner.app/Contents/MacOS/SystemDesignPartner", placement)).toBe("downloaded");
    expect(detectInstall("/usr/bin/electron", placement)).toBe("downloaded");
  });
});

describe("the check", () => {
  function setup(respond: () => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>) {
    const changes: UpdateStatus[] = [];
    const fetchLatest = vi.fn(respond);
    const checker = createUpdateChecker({
      enabled: true,
      installed: "0.9.0",
      install: "downloaded",
      arm64: true,
      fetchLatest,
      now: () => 1_000,
      onChange: (status) => changes.push(status),
    });
    return { checker, fetchLatest, changes };
  }
  const ok = async () => ({ ok: true, status: 200, json: async () => latest() });

  it("records the offer and when it checked", async () => {
    const { checker } = setup(ok);
    const status = await checker.check();
    expect(status).toMatchObject({ checking: false, failed: false, checkedAt: 1_000, offer: { version: "1.0.0" } });
  });
  it("joins a press that arrives while a read runs", async () => {
    const { checker, fetchLatest } = setup(ok);
    await Promise.all([checker.check(), checker.check()]);
    expect(fetchLatest).toHaveBeenCalledTimes(1);
  });
  it("reports a failed check and keeps an offer found earlier", async () => {
    let fail = false;
    const { checker } = setup(async () => {
      if (fail) throw new Error("offline");
      return ok();
    });
    await checker.check();
    fail = true;
    expect(await checker.check()).toMatchObject({ failed: true, checking: false, checkedAt: 1_000, offer: { version: "1.0.0" } });
  });
  it("treats an HTTP error as a failed check", async () => {
    const { checker } = setup(async () => ({ ok: false, status: 403, json: async () => ({}) }));
    expect(await checker.check()).toMatchObject({ failed: true, offer: null });
  });
  it("reads nothing in a copy run from source", async () => {
    const fetchLatest = vi.fn();
    const checker = createUpdateChecker({ enabled: false, installed: "1.0.0", install: "downloaded", arm64: true, fetchLatest, now: Date.now, onChange: () => {} });
    await checker.check();
    expect(fetchLatest).not.toHaveBeenCalled();
  });
  it("checks 10 seconds after launch and every 4 hours after", () => {
    vi.useFakeTimers();
    try {
      const check = vi.fn();
      scheduleChecks(check);
      expect(FIRST_CHECK_MS).toBe(10_000);
      expect(CHECK_EVERY_MS).toBe(4 * 3_600_000);
      vi.advanceTimersByTime(FIRST_CHECK_MS - 1);
      expect(check).toHaveBeenCalledTimes(0);
      vi.advanceTimersByTime(1);
      expect(check).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(CHECK_EVERY_MS);
      expect(check).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the lines for each state", () => {
  const offer = { version: "1.0.0", releasePage: "https://example.test/r", dmgUrl: "https://example.test/a.dmg" };
  const base: UpdateStatus = { enabled: true, installed: "0.9.0", install: "downloaded", checking: false, checkedAt: 0, failed: false, offer };
  const now = 2 * 3_600_000 + 5 * 60_000;

  it("tells a Homebrew copy to run the brew command, with Copy command", () => {
    const step = updateStep({ ...base, install: "homebrew" }, now);
    expect(step.summary).toEqual({ before: "Version ", linkText: "1.0.0", after: " is available. Checked 2h ago." });
    expect(step).toMatchObject({ instruction: "Run this command to update:", command: HOMEBREW_COMMAND, installed: "You have 0.9.0" });
    expect(HOMEBREW_COMMAND).toBe("brew update && brew upgrade --cask phuhien92/tap/systemdesignpartner");
    expect(step.primary).toEqual({ kind: "copy", label: "Copy command", command: HOMEBREW_COMMAND });
  });
  it("gives a downloaded copy a Download link to this Mac's disk image", () => {
    const step = updateStep(base, now);
    expect(step.command).toBeUndefined();
    expect(step.primary).toEqual({ kind: "download", label: "Download", href: offer.dmgUrl });
  });
  it("says up to date, checking and failed", () => {
    expect(updateStep({ ...base, offer: null }, now).summary.before).toBe("Up to date. Checked 2h ago.");
    expect(updateStep({ ...base, offer: null, checking: true, checkedAt: null }, now).summary.before).toBe("Checking for updates…");
    const failed = updateStep({ ...base, offer: null, failed: true }, now);
    expect(failed.summary.before).toBe("Updates could not be checked.");
    expect(failed.primary).toEqual({ kind: "retry", label: "Try again" });
    expect(failed.checkLabel).toBe("");
  });
  it("keeps the offer and notes the failure when a later check fails", () => {
    const step = updateStep({ ...base, failed: true }, now);
    expect(step.primary?.kind).toBe("download");
    expect(step.summary.after).toContain("The latest check failed.");
  });
  it("disables Check for updates while checking", () => {
    expect(updateStep({ ...base, checking: true }, now)).toMatchObject({ checkLabel: "Checking…", checkDisabled: true });
  });
  it("words the age of a check", () => {
    expect(checkedAgo(0, 30_000)).toBe("Checked just now.");
    expect(checkedAgo(0, 5 * 60_000)).toBe("Checked 5m ago.");
    expect(checkedAgo(0, 50 * 3_600_000)).toBe("Checked 2d ago.");
  });
});

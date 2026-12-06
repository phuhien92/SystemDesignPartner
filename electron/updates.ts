import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { InstallKind, UpdateOffer, UpdateStatus } from "../src/entities/updates/model/types";

export const REPOSITORY = "phuhien92/SystemDesignPartner";
export const FIRST_CHECK_MS = 10_000;
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;

/** Core versions only, such as "1.2.3" or "v1.2.3". A prerelease or anything else is not comparable. */
export function parseVersion(text: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function isNewer(candidate: string, installed: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(installed);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** The offer in a `releases/latest` answer, or null when it is not newer or has no disk image for this Mac. */
export function offerFrom(release: unknown, installed: string, arm64: boolean): UpdateOffer | null {
  if (!release || typeof release !== "object") return null;
  const { tag_name: tag, assets } = release as { tag_name?: unknown; assets?: unknown };
  if (typeof tag !== "string" || !parseVersion(tag) || !isNewer(tag, installed)) return null;
  const dmg = `SystemDesignPartner-${arm64 ? "arm64" : "x64"}.dmg`;
  const listed = Array.isArray(assets) && assets.some((asset) => (asset as { name?: unknown } | null)?.name === dmg);
  if (!listed) return null;
  // Built from the validated tag, never from a URL in the answer, so the links stay on this repository.
  return {
    version: tag.replace(/^v/, ""),
    releasePage: `https://github.com/${REPOSITORY}/releases/tag/${tag}`,
    dmgUrl: `https://github.com/${REPOSITORY}/releases/download/${tag}/${dmg}`,
  };
}

type Placement = { caskroomRoots?: string[]; applicationsDirs?: string[] };

/**
 * Homebrew when it keeps a Caskroom record for this app and the running copy is the one it installs.
 * A copy made by `pnpm run install:mac` or dragged from a DMG counts as downloaded.
 */
export function detectInstall(exePath: string, placement: Placement = {}): InstallKind {
  const caskroomRoots = placement.caskroomRoots ?? ["/opt/homebrew/Caskroom", "/usr/local/Caskroom"];
  const applicationsDirs = placement.applicationsDirs ?? ["/Applications", path.join(os.homedir(), "Applications")];
  const bundle = /^(.*?[/\\]SystemDesignPartner\.app)[/\\]/.exec(exePath)?.[1];
  if (!bundle) return "downloaded";
  const inApplications = applicationsDirs.some((dir) => path.dirname(bundle) === dir);
  const recorded = caskroomRoots.some((root) => existsSync(path.join(root, "systemdesignpartner")));
  return inApplications && recorded ? "homebrew" : "downloaded";
}

type LatestResponse = { ok: boolean; status: number; json: () => Promise<unknown> };

export type UpdateCheckerDeps = {
  enabled: boolean;
  installed: string;
  install: InstallKind;
  arm64: boolean;
  fetchLatest: (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<LatestResponse>;
  now: () => number;
  onChange: (status: UpdateStatus) => void;
};

export function createUpdateChecker(deps: UpdateCheckerDeps) {
  let status: UpdateStatus = {
    enabled: deps.enabled,
    installed: deps.installed,
    install: deps.install,
    checking: false,
    checkedAt: null,
    failed: false,
    offer: null,
  };
  let running: Promise<UpdateStatus> | null = null;

  function set(next: Partial<UpdateStatus>) {
    status = { ...status, ...next };
    deps.onChange(status);
  }

  async function read(): Promise<void> {
    try {
      const response = await deps.fetchLatest(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": `SystemDesignPartner/${deps.installed}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      const offer = offerFrom(await response.json(), deps.installed, deps.arm64);
      set({ checking: false, failed: false, checkedAt: deps.now(), offer });
    } catch {
      set({ checking: false, failed: true });
    }
  }

  return {
    status: () => status,
    /** A press while a read runs joins it. */
    check(): Promise<UpdateStatus> {
      if (!deps.enabled) return Promise.resolve(status);
      if (!running) {
        set({ checking: true });
        running = read().then(() => {
          running = null;
          return status;
        });
      }
      return running;
    },
  };
}

type Timers = {
  setTimeout: (run: () => void, ms: number) => unknown;
  setInterval: (run: () => void, ms: number) => unknown;
};

/** A first check shortly after launch, then one every four hours while the app is open. */
export function scheduleChecks(check: () => unknown, timers: Timers = { setTimeout, setInterval }) {
  timers.setTimeout(() => void check(), FIRST_CHECK_MS);
  timers.setInterval(() => void check(), CHECK_EVERY_MS);
}

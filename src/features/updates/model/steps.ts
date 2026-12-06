import type { UpdateStatus } from "../../../entities/updates/model/types";

export const HOMEBREW_COMMAND = "brew update && brew upgrade --cask phuhien92/tap/systemdesignpartner";

export type UpdateStep = {
  /** "Version 1.1.0 is available. Checked 2h ago." with the version drawn as a link when `linkText` is set. */
  summary: { before: string; linkText?: string; after: string };
  /** What to do next, above the command or beside the Download button. */
  instruction?: string;
  command?: string;
  note?: string;
  /** "You have 1.0.0" */
  installed?: string;
  checkLabel: string;
  checkDisabled: boolean;
  primary?:
    | { kind: "copy"; label: string; command: string }
    | { kind: "download"; label: string; href: string }
    | { kind: "retry"; label: string };
};

export function checkedAgo(checkedAt: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - checkedAt) / 60_000);
  if (minutes < 1) return "Checked just now.";
  if (minutes < 60) return `Checked ${minutes}m ago.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Checked ${hours}h ago.`;
  return `Checked ${Math.floor(hours / 24)}d ago.`;
}

/** Every line the update popover and the Settings Version row show, for each state. */
export function updateStep(status: UpdateStatus, now: number): UpdateStep {
  const checkLabel = status.checking ? "Checking…" : "Check for updates";
  const base = { checkLabel, checkDisabled: status.checking, installed: `You have ${status.installed}` };
  const checked = status.checkedAt === null ? "" : ` ${checkedAgo(status.checkedAt, now)}`;

  if (!status.enabled) {
    return { summary: { before: "Updates are checked in installed copies, not in one run from source.", after: "" }, checkLabel, checkDisabled: true };
  }

  if (status.offer) {
    const failure = status.failed ? " The latest check failed." : "";
    const summary = { before: "Version ", linkText: status.offer.version, after: ` is available.${checked}${failure}` };
    if (status.install === "homebrew") {
      return {
        ...base,
        summary,
        instruction: "Run this command to update:",
        command: HOMEBREW_COMMAND,
        primary: { kind: "copy", label: "Copy command", command: HOMEBREW_COMMAND },
      };
    }
    return {
      ...base,
      summary,
      instruction: "Download it, then drag it to Applications to replace this copy.",
      note: "macOS asks once before it opens the new copy.",
      primary: { kind: "download", label: "Download", href: status.offer.dmgUrl },
    };
  }

  if (status.checking && status.checkedAt === null) {
    return { ...base, summary: { before: "Checking for updates…", after: "" } };
  }
  if (status.failed) {
    return {
      ...base,
      summary: { before: "Updates could not be checked.", after: " Check your connection, then try again." },
      // Try again is the check; a second button would do the same thing.
      checkLabel: "",
      primary: { kind: "retry", label: "Try again" },
    };
  }
  if (status.checkedAt === null) return { ...base, summary: { before: "Not checked yet.", after: "" } };
  return { ...base, summary: { before: `Up to date.${checked}`, after: "" } };
}

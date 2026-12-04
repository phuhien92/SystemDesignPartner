// Usage (through vite-node, which resolves the shared TypeScript the app also uses):
//   pnpm exec vite-node scripts/release-notes.ts validate
//   pnpm exec vite-node scripts/release-notes.ts change --base origin/main
import { execFileSync } from "node:child_process";
import { ledgerErrors, parseNameStatus, validateAll } from "./release-notes/lib";

const root = process.cwd();
const [command, ...rest] = process.argv.slice(2);

function fail(errors: string[]): never {
  for (const error of errors) console.error(`release-notes: ${error}`);
  process.exit(1);
}

if (command === "validate") {
  const errors = validateAll(root);
  if (errors.length > 0) fail(errors);
  console.log("release-notes: every change file is valid.");
} else if (command === "change") {
  const base = rest[rest.indexOf("--base") + 1];
  if (rest.indexOf("--base") < 0 || !base) fail(["change needs --base <ref>."]);
  // Three dots: the pull request's own changes since it left the base, not what the base gained since.
  const diff = execFileSync("git", ["diff", "--name-status", `${base}...HEAD`], { encoding: "utf8" });
  const errors = [...ledgerErrors(parseNameStatus(diff)), ...validateAll(root)];
  if (errors.length > 0) fail(errors);
  console.log("release-notes: this pull request adds a valid note or exclusion.");
} else {
  fail(["use `validate` or `change --base <ref>`."]);
}

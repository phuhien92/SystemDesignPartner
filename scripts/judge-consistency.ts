// Measures how well the Judge model's checklist answers match the hand-set checks of the reference interviews in
// tests/interviews/reference, and how steady its hire call is between repeats. It calls the model, so it runs only on
// request: pnpm run judge:consistency [--repeats 3] [--dry-run]. One repeat is up to 4 model calls per interview (three
// checklist runs and the write-up), 5 interviews, so the default 3 repeats are up to 60 calls before transport retries.
// --dry-run answers from the hand-set checks instead of a model, to prove the script itself without a key.
import { chatCompletion } from "../src/shared/lib/ai/chatCompletion";
import { defaultSettings } from "../src/entities/settings/model/types";
import { runJudge, type Chat } from "../src/features/judge/lib/runJudge";
import { CHECKLIST } from "../src/features/interviews/model/checklist";
import { REFERENCES, type Reference } from "../tests/interviews/reference";

const args = process.argv.slice(2).filter((a) => a !== "--");
const dryRun = args.includes("--dry-run");
const repeatsAt = args.indexOf("--repeats");
const repeats = repeatsAt >= 0 ? Number(args[repeatsAt + 1]) : 3;
const apiKey = process.env.OPENROUTER_API_KEY ?? "";
const model = process.env.JUDGE_MODEL ?? defaultSettings.smartModel;

if (!Number.isInteger(repeats) || repeats < 1) {
  console.error("--repeats needs a whole number of 1 or more.");
  process.exit(2);
}
if (!dryRun && apiKey === "") {
  console.error("OPENROUTER_API_KEY is not set, so nothing was called. Set it, or pass --dry-run to test the script without a model.");
  process.exit(2);
}

/** Answers the checklist from the hand-set checks, quoting the candidate's first line. */
function handSet(ref: Reference): Chat {
  const quote = ref.session.transcript!.find((t) => t.role === "user")!.text;
  return async (_k, _m, messages) =>
    messages[0].content.includes("against a checklist")
      ? JSON.stringify({
          checks: CHECKLIST.map((c) => {
            const met = ref.met.includes(c.id);
            return { id: c.id, quote: met ? quote : "", at: "", hinted: ref.hinted.includes(c.id), met };
          }),
        })
      : JSON.stringify({ summary: "dry run", takeaways: [], doDifferently: [], keepDoing: [] });
}

/** Cohen's kappa for two yes/no ratings given as counts: [both yes, model yes only, expected yes only, both no]. */
function kappa([yy, yn, ny, nn]: [number, number, number, number]): number {
  const n = yy + yn + ny + nn;
  const observed = (yy + nn) / n;
  const chance = ((yy + yn) * (yy + ny) + (ny + nn) * (yn + nn)) / (n * n);
  return chance === 1 ? 1 : (observed - chance) / (1 - chance);
}

const pooled: [number, number, number, number] = [0, 0, 0, 0];
const perCheck = new Map<string, { agree: number; total: number }>();
let panels = 0;
let failures = 0;
let emptyChairs = 0;
let hireMatches = 0;

for (const ref of REFERENCES) {
  const decisions: string[] = [];
  for (let i = 0; i < repeats; i++) {
    try {
      const report = await runJudge(apiKey, model, ref.session, () => undefined, dryRun ? handSet(ref) : chatCompletion);
      panels++;
      decisions.push(report.decision ?? "?");
      if (report.decision === ref.decision) hireMatches++;
      if ((report.runs?.succeeded ?? 3) < (report.runs?.attempted ?? 3)) emptyChairs++;
      for (const c of report.checks ?? []) {
        const expected = ref.met.includes(c.id);
        pooled[c.met ? (expected ? 0 : 1) : expected ? 2 : 3]++;
        const row = perCheck.get(c.id) ?? { agree: 0, total: 0 };
        row.total++;
        if (c.met === expected) row.agree++;
        perCheck.set(c.id, row);
      }
    } catch (e) {
      failures++;
      console.error(`  ${ref.label} (${ref.id}) repeat ${i + 1} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log(`${ref.id} (${ref.level}): expected ${ref.decision}; got ${decisions.join(", ") || "nothing"}`);
}

console.log("\nPer-check agreement with the hand-set checks (lowest first):");
[...perCheck.entries()]
  .sort((a, b) => a[1].agree / a[1].total - b[1].agree / b[1].total)
  .forEach(([id, r]) => console.log(`  ${id.padEnd(16)} ${r.agree}/${r.total}`));
console.log(
  `\n${panels} usable result(s), ${failures} failed, ${emptyChairs} with at least one empty chair, on ${dryRun ? "a dry run" : model}.`,
);
if (panels === 0) {
  console.error("No usable result: every attempt failed, so nothing was measured.");
  process.exit(1);
}
console.log(`Cohen's kappa against the hand-set checks: ${kappa(pooled).toFixed(3)}`);
console.log(`Hire call matches the hand-set call: ${hireMatches}/${panels} (${((hireMatches / panels) * 100).toFixed(1)}%)`);

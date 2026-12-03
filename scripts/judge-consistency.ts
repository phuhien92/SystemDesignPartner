// Measures how well the Judge model's checklist answers match the hand-set checks of the reference interviews in
// tests/interviews/reference, and how much the hire call moves between repeated runs. It calls the model, so it runs
// only on request: pnpm run judge:consistency [-- --repeats 5] [--dry-run].
// --dry-run answers from the hand-set checks instead of a model, to prove the script itself without a key.
import { chatCompletion } from "../src/shared/lib/ai/chatCompletion";
import { defaultSettings } from "../src/entities/settings/model/types";
import { runJudge, type Chat } from "../src/features/judge/lib/runJudge";
import { CHECKLIST } from "../src/features/interviews/model/checklist";
import { REFERENCES, referenceSession, type Reference } from "../tests/interviews/reference/references";

const args = process.argv.slice(2);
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

function handSet(ref: Reference): Chat {
  return async (_k, _m, messages) =>
    messages[0].content.includes("against a checklist")
      ? JSON.stringify({
          checks: CHECKLIST.map((c) => {
            const met = ref.met.includes(c.id);
            return { id: c.id, quote: met ? "hand-set" : "", at: "00:00", hinted: ref.hinted.includes(c.id), met };
          }),
        })
      : JSON.stringify({ summary: "dry run", takeaways: [], doDifferently: [], keepDoing: [] });
}

let agreeing = 0;
let total = 0;
for (const ref of REFERENCES) {
  const decisions: string[] = [];
  let agree = 0;
  let failed = 0;
  for (let i = 0; i < repeats; i++) {
    try {
      const report = await runJudge(apiKey, model, referenceSession(ref), () => undefined, dryRun ? handSet(ref) : chatCompletion);
      decisions.push(report.decision ?? "?");
      for (const c of report.checks ?? []) agree += c.met === ref.met.includes(c.id) ? 1 : 0;
      total += CHECKLIST.length;
    } catch (e) {
      failed++;
      console.error(`  ${ref.name} repeat ${i + 1} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  agreeing += agree;
  const pct = decisions.length ? ((agree / (decisions.length * CHECKLIST.length)) * 100).toFixed(1) : "n/a";
  console.log(`${ref.name} (${ref.level}): expected ${ref.decision}; got ${decisions.join(", ") || "nothing"}; checks matching the hand-set ones ${pct}%${failed ? `; ${failed} failed` : ""}`);
}
console.log(`Overall check agreement with the hand-set checks: ${total ? ((agreeing / total) * 100).toFixed(1) : "n/a"}% over ${repeats} repeat(s) of ${REFERENCES.length} interviews on ${dryRun ? "a dry run" : model}.`);

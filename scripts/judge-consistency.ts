// Measures how well the Judge model's checklist answers match the hand-set checks of the reference interviews in
// tests/interviews/reference, and how steady its hire call is between repeats. It calls the model, so it runs only on
// request: pnpm run judge:consistency [--repeats 3] [--dry-run]. One repeat is up to 4 model calls per interview (three
// checklist runs and the write-up), 5 interviews, so the default 3 repeats are up to 60 calls before transport retries.
// --dry-run answers from the hand-set checks instead of a model, to prove the script itself without a key.
import { chatCompletion } from "../src/shared/lib/ai/chatCompletion";
import { defaultSettings } from "../src/entities/settings/model/types";
import { runJudge, type Chat } from "../src/features/judge/lib/runJudge";
import { CHECKLIST } from "../src/features/interviews/model/checklist";
import { runConsistency } from "../tests/interviews/reference/consistency";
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

const result = await runConsistency(
  REFERENCES,
  repeats,
  (ref) => runJudge(apiKey, model, ref.session, () => undefined, dryRun ? handSet(ref) : chatCompletion),
  (message) => console.error(`  ${message}`),
);
console.log(result.lines.join("\n"));
console.log(`Judged on ${dryRun ? "a dry run" : model}.`);
process.exit(result.exitCode);

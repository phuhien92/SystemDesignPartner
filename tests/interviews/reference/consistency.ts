import type { JudgeReport } from "../../../src/entities/recording/model/types";
import type { Reference } from "./index";

export type Consistency = {
  panels: number;
  failures: number;
  emptyChairs: number;
  hireMatches: number;
  /** Cohen's kappa of the model's checks against the hand-set ones, pooled over every panel. */
  kappa: number;
  perCheck: { id: string; agree: number; total: number }[];
  lines: string[];
  /** 0 when something was measured; 1 when every attempt failed. */
  exitCode: number;
};

/** Cohen's kappa for two yes/no ratings given as counts: [both yes, model yes only, expected yes only, both no]. */
function kappa([yy, yn, ny, nn]: [number, number, number, number]): number {
  const n = yy + yn + ny + nn;
  const observed = (yy + nn) / n;
  const chance = ((yy + yn) * (yy + ny) + (ny + nn) * (yn + nn)) / (n * n);
  return chance === 1 ? 1 : (observed - chance) / (1 - chance);
}

/** Judges each reference `repeats` times with `judge` and measures it against the hand-set key. */
export async function runConsistency(
  references: readonly Reference[],
  repeats: number,
  judge: (ref: Reference) => Promise<JudgeReport>,
  onError: (message: string) => void = () => undefined,
): Promise<Consistency> {
  const pooled: [number, number, number, number] = [0, 0, 0, 0];
  const perCheck = new Map<string, { agree: number; total: number }>();
  const lines: string[] = [];
  let panels = 0;
  let failures = 0;
  let emptyChairs = 0;
  let hireMatches = 0;

  for (const ref of references) {
    const decisions: string[] = [];
    for (let i = 0; i < repeats; i++) {
      try {
        const report = await judge(ref);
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
        onError(`${ref.id} repeat ${i + 1} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    lines.push(`${ref.id} (${ref.level}): expected ${ref.decision}; got ${decisions.join(", ") || "nothing"}`);
  }

  const rows = [...perCheck.entries()].map(([id, r]) => ({ id, ...r })).sort((a, b) => a.agree / a.total - b.agree / b.total);
  lines.push("", "Per-check agreement with the hand-set checks (lowest first):", ...rows.map((r) => `  ${r.id.padEnd(16)} ${r.agree}/${r.total}`));
  lines.push("", `${panels} usable result(s), ${failures} failed, ${emptyChairs} with at least one empty chair.`);
  if (panels === 0) {
    lines.push("No usable result: every attempt failed, so nothing was measured.");
    return { panels, failures, emptyChairs, hireMatches, kappa: NaN, perCheck: rows, lines, exitCode: 1 };
  }
  const k = kappa(pooled);
  lines.push(`Cohen's kappa against the hand-set checks: ${k.toFixed(3)}`);
  lines.push(`Hire call matches the hand-set call: ${hireMatches}/${panels} (${((hireMatches / panels) * 100).toFixed(1)}%)`);
  return { panels, failures, emptyChairs, hireMatches, kappa: k, perCheck: rows, lines, exitCode: 0 };
}

import { describe, expect, it } from "vitest";
import { runJudge } from "../../src/features/judge/lib/runJudge";
import { runConsistency } from "./reference/consistency";
import { REFERENCES } from "./reference";
import { scriptedModel } from "./reference/scripted";

// Intent source: the approved fair-scoring plan, reference-set part - the consistency script reports agreement with the hand-set checks (Cohen's
// kappa), how often the hire call matches, and failures; an experiment where nothing worked must not look successful.

const first = [REFERENCES[0]];
const errors: string[] = [];

describe("consistency report", () => {
  it("counts a model that misses two hand-set checks as disagreement, with the kappa worked out from the counts", async () => {
    // Practice 1 has 38 hand-set checks. Missing two in every run of two panels: yes/yes 72, expected-yes only 4, both no 4.
    const result = await runConsistency(first, 2, (ref) => runJudge("k", "m", ref.session, () => undefined, scriptedModel(ref, (_r, id) => id === "req-functional" || id === "req-quality").chat));
    expect(result.panels).toBe(2);
    expect(result.failures).toBe(0);
    expect(result.hireMatches).toBe(2);
    expect(result.perCheck[0]).toMatchObject({ id: "req-functional", agree: 0, total: 2 });
    // observed 76/80, chance (72*76 + 8*4)/6400 = 0.86, so kappa = (0.95 - 0.86) / (1 - 0.86).
    expect(result.kappa).toBeCloseTo(0.6429, 3);
    expect(result.exitCode).toBe(0);
  });

  it("counts a panel that lost a run as an empty chair, still measured", async () => {
    const result = await runConsistency(first, 2, (ref) => {
      const inner = scriptedModel(ref).chat;
      let n = 0;
      return runJudge("k", "m", ref.session, () => undefined, async (...args) => {
        if (args[2][0].content.includes("against a checklist") && n++ === 0) throw new Error("rate limited");
        return inner(...args);
      });
    });
    expect(result.panels).toBe(2);
    expect(result.emptyChairs).toBe(2);
    expect(result.kappa).toBe(1);
    expect(result.exitCode).toBe(0);
  });

  it("is a failed experiment when every attempt fails", async () => {
    const result = await runConsistency(REFERENCES, 2, () => runJudge("k", "m", REFERENCES[0].session, () => undefined, async () => "not json"), (m) => errors.push(m));
    expect(result.panels).toBe(0);
    expect(result.failures).toBe(10);
    expect(errors).toHaveLength(10);
    expect(result.exitCode).toBe(1);
    expect(result.lines.join("\n")).toContain("No usable result");
    expect(result.kappa).toBeNaN();
  });
});

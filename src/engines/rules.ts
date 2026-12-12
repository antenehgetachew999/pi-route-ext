// RulesEngine: no LLM. Heuristics over session features only; never reads task text (R2, S4).
// Its thresholds are engine heuristics, not policy: the policy can still overrule every answer.
import type { Advice, DecisionEngine, EngineContext, Features } from "./types.ts";

export interface RulesEngineOptions {
  /** Policy-agnostic names of the two ends of the ladder. */
  strong: string;
  cheap: string;
}

export class RulesEngine implements DecisionEngine {
  readonly name = "rules";
  private readonly o: RulesEngineOptions;
  constructor(o: RulesEngineOptions = { strong: "strong", cheap: "cheap" }) { this.o = o; }

  advise(f: Features, _ctx?: EngineContext): Advice {
    const { strong, cheap } = this.o;
    if (f.current === null) {
      return { model: strong, effort: "medium", confidence: 0.6, rationale: "first request: plan on the strong model" };
    }
    // Failure signals: go strong and think harder.
    const trouble: string[] = [];
    if (f.failed_commands_in_row >= 1) trouble.push(`${f.failed_commands_in_row} failed command(s) in a row`);
    if (f.failing_test_runs_after_edit >= 1) trouble.push(`${f.failing_test_runs_after_edit} failing test run(s) after edits`);
    if (f.same_region_edits_last_10 >= 3) trouble.push(`${f.same_region_edits_last_10} edits to the same file`);
    if (trouble.length) {
      return { model: strong, effort: "high", confidence: Math.min(0.95, 0.6 + 0.1 * trouble.length), rationale: trouble.join("; ") };
    }
    // No forward progress is trouble only on the cheap model; exploring on the strong model is normal.
    if (f.turns_without_progress >= 3 && f.current !== strong) {
      return { model: strong, effort: "medium", confidence: 0.6, rationale: `${f.turns_without_progress} turns without progress on ${f.current}` };
    }
    if (f.progress_turns_in_row >= 3) {
      return { model: cheap, effort: "low", confidence: Math.min(0.9, 0.5 + 0.08 * f.progress_turns_in_row), rationale: `${f.progress_turns_in_row} clean turns in a row` };
    }
    return { model: f.current, effort: f.current_effort ?? "medium", confidence: 0.5, rationale: "no signal: stay" };
  }
}

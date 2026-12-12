// JevEngine: asks the hosted Jev decision model (a Pi classifier, reached with the OpenRouter key).
// Jev reads session features and, when enabled, the task text: that is the S4 exposure. Floors
// still clamp last in the gate, so text can raise cost but cannot push below a floor (R1b).
// If Jev is unreachable or slow, the engine returns RulesEngine's advice and says so.
import type { Advice, DecisionEngine, EngineContext, Features } from "./types.ts";
import { RulesEngine } from "./rules.ts";

/** Structural subset of pi-ai's classifier API, injected so tests need no network. */
export interface ClassifyQuestion { type: "choice"; instructions: string; criteria: Record<string, string> }
export interface ClassifyAnswer { type: string; choice?: string; probabilities?: Record<string, number>; confidence?: number }
export interface ClassifyResult { stopReason: string; errorMessage?: string; answers: Record<string, ClassifyAnswer>; usage?: { cost?: { total?: number } } }
export type ClassifyFn = (state: Record<string, unknown>, questions: Record<string, ClassifyQuestion>, signal?: AbortSignal) => Promise<ClassifyResult>;

export interface JevOptions {
  classify: ClassifyFn | null;
  strong: string;
  cheap: string;
  every_n_turns: number;
  include_task_text: boolean;
  task_text_chars: number;
  timeout_ms: number;
}

const QUESTIONS: Record<string, ClassifyQuestion> = {
  model: {
    type: "choice",
    instructions:
      "A coding agent is about to make its next model request. Given the session `features` (and `task` when present), " +
      "which model should serve this request?",
    criteria: {
      cheap: "Routine next step: reading files, small or mechanical edits, re-running tests after progress",
      strong: "Hard step: debugging repeated failures, design decisions, cross-cutting or subtle changes",
    },
  },
  effort: {
    type: "choice",
    instructions: "How much reasoning effort does this next request need?",
    criteria: { low: "Mechanical step", medium: "Ordinary step", high: "Difficult reasoning or debugging" },
  },
};

export class JevEngine implements DecisionEngine {
  readonly name = "jev";
  private readonly fallback: RulesEngine;
  private last: { turn: number; advice: Advice } | null = null;
  /** Spend on Jev calls in this process (USD), reported in the receipt. */
  spent_usd = 0;

  private readonly o: JevOptions;

  constructor(o: JevOptions) {
    this.o = o;
    this.fallback = new RulesEngine({ strong: o.strong, cheap: o.cheap });
  }

  async advise(f: Features, ctx: EngineContext = {}): Promise<Advice> {
    // Reuse the last answer between calls to limit latency (S4 noted Jev latency before first token).
    const due = f.reason === "user" || this.last === null || f.turn_index - this.last.turn >= this.o.every_n_turns;
    if (!due && this.last) return { ...this.last.advice, rationale: `reused (turn ${this.last.turn}): ${this.last.advice.rationale}` };
    if (!this.o.classify) return this.fallbackAdvice(f, "jev unavailable: no classifier model with credentials");

    const state: Record<string, unknown> = {
      features: {
        turn_index: f.turn_index, current_model: f.current, context_tokens: f.context_tokens,
        failed_commands_in_row: f.failed_commands_in_row, failing_test_runs_after_edit: f.failing_test_runs_after_edit,
        same_region_edits_last_10: f.same_region_edits_last_10, turns_without_progress: f.turns_without_progress,
        progress_turns_in_row: f.progress_turns_in_row, recent_tools: ctx.recentTools ?? [],
      },
    };
    if (this.o.include_task_text && ctx.taskText) state.task = ctx.taskText.slice(0, this.o.task_text_chars);

    const timeout = AbortSignal.timeout(this.o.timeout_ms);
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
    try {
      const r = await this.o.classify(state, QUESTIONS, signal);
      this.spent_usd += r.usage?.cost?.total ?? 0;
      if (r.stopReason !== "stop") return this.fallbackAdvice(f, `jev error: ${r.errorMessage ?? r.stopReason}`);
      const m = r.answers.model;
      const e = r.answers.effort;
      const model = m?.choice === "cheap" ? this.o.cheap : m?.choice === "strong" ? this.o.strong : null;
      if (!model) return this.fallbackAdvice(f, "jev returned no model choice");
      const effort = e?.choice === "low" || e?.choice === "high" ? e.choice : "medium";
      const p = m?.probabilities ?? {};
      const advice: Advice = {
        model, effort, confidence: Number(m?.confidence ?? 0.5),
        rationale: `jev: P(cheap)=${(p.cheap ?? 0).toFixed(2)} P(strong)=${(p.strong ?? 0).toFixed(2)}`,
      };
      this.last = { turn: f.turn_index, advice };
      return advice;
    } catch (err) {
      return this.fallbackAdvice(f, `jev failed: ${(err as Error).message}`);
    }
  }

  private fallbackAdvice(f: Features, why: string): Advice {
    const a = this.fallback.advise(f);
    return { ...a, rationale: `${why}; rules fallback: ${a.rationale}` };
  }
}

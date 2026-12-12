// RouteCommand text and end-of-task Receipt (R7). Both read the same decision records as the trace,
// so /route, receipt.json and traces/*.jsonl never disagree (A15: headless runs get receipt.json).
import type { DecisionRecord } from "../trace/writer.ts";
import type { Prices } from "../types.ts";

const RULE_WORDS: Record<string, string> = {
  "stay": "no rule asked for a change",
  "engine.advice": "followed the engine's advice",
  "policy.allowed_models": "engine named a model outside the allowed list",
  "ceiling.cost": "task hit the per-task cost ceiling, so no step-up",
  "ceiling.latency": "calls are slower than the latency target, so no step-up",
  "price.never_pays": "switching would never pay back while the cache is warm",
  "baseline.pin": "baseline run: model pinned",
  "delegate.l2": "sub-task delegated with a written spec",
  "noswitch.min_dwell": "switched too recently (minimum dwell)",
  "noswitch.warm_cache": "cache is warm and the switch would not pay back in time",
  "noswitch.small_context": "the other model's context window is too small",
  "noswitch.pinned": "routing is off; using the pinned model",
  "noswitch.incompatible_history": "cannot go back to Gemini after another model made tool calls (use delegate)",
  "stepdown.progress": "steady progress, cache cold or break-even met: stepping down",
};

export function ruleWords(rule: string): string {
  if (RULE_WORDS[rule]) return RULE_WORDS[rule]!;
  if (rule.startsWith("stepup.")) return `trouble signal (${rule.slice(7).replace(/_/g, " ")}): stepping up`;
  if (rule.startsWith("floor.")) return `touched ${rule.slice(6)}/ code: safety floor requires the strong model`;
  return rule;
}

/** One plain-words line per decision. */
export function explain(r: DecisionRecord): string {
  const to = `${r.to.model}${r.to.effort ? ` (${r.to.effort})` : ""}`;
  const head = r.switched ? `switched ${r.from?.model} -> ${to}` : `stayed on ${to}`;
  const cache = r.cache.state_stay ? `, cache ${r.cache.state_stay}${r.cache.idle_s !== null ? ` (idle ${r.cache.idle_s}s of ${r.cache.ttl_s}s)` : ""}` : "";
  const est = r.est ? `, est. next call stay ${r.est.stay_token_eq} vs switch ${r.est.switch_token_eq} units${r.est.breakeven_calls !== null ? `, pays back after ${r.est.breakeven_calls} calls` : ", never pays back"}` : "";
  const cost = r.usage ? `, cost $${r.usage.cost_total.toFixed(4)}, cache read ${r.usage.cacheRead}` : "";
  const extra = r.floor_conflict ? ` [floor conflicts with ${r.floor_conflict}]` : r.escalate_l2 ? " [escalate via delegate]" : "";
  return `#${r.decision_id} ${r.level} ${head}. Why: ${ruleWords(r.policy_rule)}${cache}${est}${cost}.${extra}`;
}

export interface Receipt {
  type: "receipt";
  run_id: string;
  task_id: string | null;
  policy_version: string;
  decisions: number;
  switches: number;
  model_mix: Record<string, number>;
  cost_usd: number;
  cost_from_provider: boolean;
  cache_hit_rate: number | null;
  floors_applied: number;
  l2_subtasks: number;
  /** ESTIMATE: same token counts repriced at the pinned strong model's rates, cache reuse as observed. */
  est_cost_pinned_strong_usd: number;
  est_label: "ESTIMATE";
  aborted: boolean;
  /** $0: every call uses free-tier keys (AI Studio free tier, OpenRouter :free). */
  actual_spend_usd?: number;
  /** Input tokens x reference input price + output tokens x reference output price (prices.json `reference`). */
  reference_spend_usd?: number;
  tokens_in?: number;
  tokens_out?: number;
}

export function buildReceipt(records: readonly DecisionRecord[], prices: Prices, aborted: boolean): Receipt {
  const strong = prices.models.strong;
  const mix: Record<string, number> = {};
  let cost = 0, fromProvider = true, read = 0, inputAll = 0, pinned = 0, reference = 0, tokIn = 0, tokOut = 0;
  const refByModel = new Map(Object.values(prices.models).map((m) => [m.id, m.reference]));
  for (const r of records) {
    mix[r.to.model] = (mix[r.to.model] ?? 0) + 1;
    const u = r.usage;
    if (!u) continue;
    cost += u.cost_total;
    fromProvider &&= u.totalFromProvider;
    read += u.cacheRead;
    inputAll += u.input + u.cacheRead + u.cacheWrite;
    tokIn += u.input + u.cacheRead + u.cacheWrite;
    tokOut += u.output;
    const ref = refByModel.get(r.to.model);
    if (ref) reference += ((u.input + u.cacheRead + u.cacheWrite) * ref.input_usd_per_mtok + u.output * ref.output_usd_per_mtok) / 1e6;
    if (strong) {
      const p = strong.base_input_usd_per_mtok / 1e6, q = strong.output_usd_per_mtok / 1e6;
      pinned += u.cacheRead * strong.cache_read_multiplier * p + (u.input + u.cacheWrite) * strong.cache_write_multiplier * p + u.output * q;
    }
  }
  const first = records[0];
  return {
    type: "receipt",
    run_id: first?.run_id ?? "",
    task_id: first?.task_id ?? null,
    policy_version: first?.policy_version ?? "",
    decisions: records.length,
    switches: records.filter((r) => r.switched).length,
    model_mix: mix,
    cost_usd: round6(cost),
    cost_from_provider: records.some((r) => r.usage) && fromProvider,
    cache_hit_rate: inputAll > 0 ? Math.round((read / inputAll) * 1000) / 1000 : null,
    floors_applied: records.filter((r) => r.floor_applied).length,
    l2_subtasks: records.filter((r) => r.level === "L2").length,
    est_cost_pinned_strong_usd: round6(pinned),
    // Tutors' $0 rule: free-tier keys only. Reference = what the same tokens cost at published prices.
    actual_spend_usd: 0,
    reference_spend_usd: round6(reference),
    tokens_in: tokIn,
    tokens_out: tokOut,
    est_label: "ESTIMATE",
    aborted,
  };
}

export function receiptText(r: Receipt): string {
  const mix = Object.entries(r.model_mix).map(([m, n]) => `${m} x${n}`).join(", ");
  return [
    `route-ext receipt (policy ${r.policy_version})`,
    `  decisions ${r.decisions}, switches ${r.switches}, sub-tasks ${r.l2_subtasks}, floors applied ${r.floors_applied}`,
    `  model mix: ${mix || "none"}`,
    `  cost $${r.cost_usd.toFixed(4)}${r.cost_from_provider ? " (provider-billed)" : " (catalog estimate)"}, cache hit ${r.cache_hit_rate === null ? "n/a" : (r.cache_hit_rate * 100).toFixed(1) + "%"}`,
    `  ESTIMATE if pinned to strong: $${r.est_cost_pinned_strong_usd.toFixed(4)}`,
    `  actual spend $${(r.actual_spend_usd ?? 0).toFixed(2)} (free-tier keys); reference spend $${(r.reference_spend_usd ?? 0).toFixed(4)} at published prices (${r.tokens_in ?? 0} in / ${r.tokens_out ?? 0} out tokens)`,
  ].join("\n");
}

function round6(x: number): number { return Math.round(x * 1e6) / 1e6; }

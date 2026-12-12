// Shared types for route-ext. No Pi imports here so engines and the gate stay testable without Pi.

/** A policy model key such as "strong" or "cheap" (keys of policy.yaml `models`). */
export type ModelKey = string;

/** Effort is Pi's thinking level. The router offers low, medium and high. */
export type Effort = "low" | "medium" | "high";

/** Raw facts about the session, computed from Pi's message list by SignalTracker. Engine input. */
export interface Features {
  reason: "user" | "continuation" | "retry" | "direct";
  /** Assistant responses so far in this session branch. */
  turn_index: number;
  /** Policy key of the model that produced the latest successful response, or null before the first. */
  current: ModelKey | null;
  current_effort: Effort | null;
  context_tokens: number;
  touched_paths: string[];
  failed_commands_in_row: number;
  failing_test_runs_after_edit: number;
  same_region_edits_last_10: number;
  turns_without_progress: number;
  progress_turns_in_row: number;
  /** Policy 0.3.0: turns among the last 6 with forward progress (successful edit/write or passing test run). */
  forward_turns_last_6?: number;
  turns_since_switch: number;
  non_google_tool_calls_in_history: boolean;
  task_cost_usd: number;
  /** Mean latency of the current model's responses in this session, ms (0 if unknown). */
  mean_latency_ms: number;
  /**
   * Provider errors (5xx, 429, timeouts, dropped connections) in a row on the model being retried,
   * counting the attempt that just failed; 0 when this request is not a provider-error retry.
   * Kept by the router between calls (Pi drops failed attempts from `messages`). Policy v0.2.0.
   */
  provider_errors_in_row?: number;
  /** True while a `retry.failover` switch is in effect (until `failover.return` or another switch). */
  in_failover?: boolean;
  /** Successful responses from the fallback model since the failover. */
  successes_since_failover?: number;
}

/** What an engine returns. Advice only: the policy decides (spec P2). */
export interface Advice {
  model: ModelKey;
  effort: Effort;
  confidence: number;
  rationale: string;
}

export interface DecisionEngine {
  readonly name: string;
  advise(features: Features, context: EngineContext): Advice | Promise<Advice>;
}

/** Extra, engine-specific inputs. RulesEngine ignores all of it. */
export interface EngineContext {
  /** Text of the first user message (the task). Only JevEngine may read it. */
  taskText?: string;
  /** Short summary of the latest tool calls, e.g. "bash:error, edit:ok". */
  recentTools?: string[];
  signal?: AbortSignal;
}

// ---- policy.yaml -----------------------------------------------------------------------------

export interface PolicyModel { provider: string; id: string; tier: number }
export interface Rule { id: string; when: string; to_tier?: string; requires?: string }
export interface FloorRule { id: string; glob: string; min_tier: number }

export interface Policy {
  version: string;
  models: Record<ModelKey, PolicyModel>;
  allowed_models: ModelKey[];
  pinned_default: ModelKey;
  cost_ceiling_usd_per_task: number;
  latency_target_ms_per_call: number;
  floors: FloorRule[];
  step_up: Rule[];
  step_down: Rule[];
  no_switch: Rule[];
  /** retry.stay, retry.failover, failover.return (policy v0.2.0). Route mode only. */
  provider_errors: Rule[];
  switch_pricing: { horizon_calls: number; margin_pct: number };
}

// ---- prices.json -----------------------------------------------------------------------------

export interface PriceRecord {
  provider: string;
  id: string;
  base_input_usd_per_mtok: number;
  output_usd_per_mtok: number;
  cache_read_multiplier: number;
  /** Write multiplier; 1.0 when the provider charges no write premium. */
  cache_write_multiplier: number;
  cache_lifetime_s: number;
  /** Published price used for REFERENCE spend (tutors' $0 rule); the free variant itself bills $0. */
  reference?: { input_usd_per_mtok: number; output_usd_per_mtok: number; source?: string; checked?: string };
}
export interface Prices { as_of: string; models: Record<ModelKey, PriceRecord> }

// ---- cache and pricing -----------------------------------------------------------------------

export interface CacheView {
  warm: boolean;
  /** Seconds since this model's last request START (null if never used). */
  idle_s: number | null;
  ttl_s: number;
  last_request_start: string | null;
  /** Prefix tokens this model cached at its last request (0 if cold or never used). */
  covered: number;
  compaction_since: boolean;
  stale_prefix: boolean;
}

export interface Estimate {
  prefix_tokens: number;
  new_tokens: number;
  output_tokens: number;
  stay_cost_usd: number;
  switch_cost_usd: number;
  stay_token_eq: number;
  switch_token_eq: number;
  /** Calls needed for the switch to pay back; null if it never pays. */
  breakeven_calls: number | null;
  horizon_calls: number;
  breakeven_met: boolean;
}

// ---- gate ------------------------------------------------------------------------------------

export interface GateInput {
  features: Features;
  advice: Advice;
  /** Cache of the current model (staying). */
  cacheStay: CacheView | null;
  /** Estimates keyed by candidate model key (every allowed model other than current). */
  estimates: Record<ModelKey, Estimate>;
  /** Context window of each model key, from Pi's catalog. */
  contextWindows: Record<ModelKey, number>;
  routerOff: boolean;
  /** Set when this request retries a provider error: the model that failed, its effort, the streak. */
  providerError?: ProviderErrorState | null;
  /** Set while a failover is in effect: the model failed away from, and its effort. */
  failover?: FailoverState | null;
}

export interface ProviderErrorState { failed: ModelKey; failed_effort: Effort | null; streak: number; error: string }
export interface FailoverState { from: ModelKey; from_effort: Effort | null; to: ModelKey; successes: number }

export interface Decision {
  model: ModelKey;
  effort: Effort;
  policy_rule: string;
  /** Rules that fired but were overruled, in evaluation order (for /route and replay). */
  considered: string[];
  floor_applied: boolean;
  floor_overrode_ceiling: boolean;
  /** Set when an escalation was blocked in L1 and should go through the L2 delegate tool. */
  escalate_l2: boolean;
  /** Set when a floor forced a model that another safety rule (incompatible history) blocks. */
  floor_conflict: string | null;
}

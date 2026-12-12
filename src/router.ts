// RouterVirtualModel core (spec/02 section 2). Pi calls route() before every request made with router/auto.
//   features = SignalTracker(messages) ; advice = engine.advise(features)
//   estimates = SwitchPricer(current -> each candidate) ; decision = PolicyGate.decide(...)  (floors last)
//   TraceWriter.begin(record) ; return {model, thinkingLevel}
// This module has no Pi import: index.ts adapts Pi's request/ctx into RouteInput.
import { createHash } from "node:crypto";
import { decide } from "./policy/gate.ts";
import { cacheView } from "./pricing/cache-state.ts";
import { price, tokenPrice } from "./pricing/pricer.ts";
import { computeFeatures, isAssistant, recentTools, responses, taskText, textOf, type Msg } from "./signals.ts";
import { cacheFields, type DecisionRecord, type TraceWriter } from "./trace/writer.ts";
import type { RouterConfig } from "./config.ts";
import type { Advice, CacheView, Decision, DecisionEngine, Effort, Estimate, FailoverState, Features, GateInput, ModelKey, Policy, Prices, ProviderErrorState } from "./types.ts";

export interface RouteInput {
  reason: Features["reason"];
  messages: readonly Msg[];
  cwd: string;
  now_ms: number;
  contextTokens?: number | null;
  signal?: AbortSignal;
  /** For reason "retry": the request that failed (Pi's request.failed), which `messages` no longer holds. */
  failed?: FailedAttempt | null;
}

export interface FailedAttempt { provider: string; id: string; thinkingLevel?: string | null; stopReason: string | null; errorMessage: string | null }

/**
 * Transient provider trouble that a retry or another provider can fix: HTTP 5xx and 429, overload
 * and rate-limit wording, timeouts and dropped connections. Not context overflow (Pi compacts for
 * that), not 4xx request errors, not user aborts.
 */
const PROVIDER_ERROR = /\b(429|5\d\d)\b|overload|high demand|unavailable|rate.?limit|resource.?exhausted|too many requests|timed? ?out|timeout|deadline|econnreset|econnrefused|socket hang up|fetch failed|network|connection (reset|closed|lost|error)|terminated|stream (ended|closed)/i;
export function isProviderError(f: FailedAttempt | null | undefined): boolean {
  if (!f || f.stopReason !== "error") return false;
  const msg = f.errorMessage ?? "";
  if (/context|too long|maximum.*tokens|prompt is too/i.test(msg) && !/\b(429|5\d\d)\b/.test(msg)) return false;
  return PROVIDER_ERROR.test(msg);
}

export interface RouteOutput { key: ModelKey; effort: Effort; decision: Decision; record: DecisionRecord }

export interface RouterDeps {
  policy: Policy;
  prices: Prices;
  config: RouterConfig;
  engine: DecisionEngine;
  writer: TraceWriter;
  sessionId: string;
  /** Context window per model key (Pi catalog). */
  contextWindows: Record<ModelKey, number>;
  /** Cache lifetime per model key: Pi catalog promptCache when known, else prices.json (A7). */
  ttl_s: Record<ModelKey, number>;
}

/** Rough token count of text (4 characters per token); used only for the new-token estimate. */
export function approxTokens(chars: number): number { return Math.ceil(chars / 4); }

const DEFAULT_OUTPUT_TOKENS = 400;

export class Router {
  private decisionId = 0;
  private lastCompactionMs: number | null = null;
  /** Provider errors in a row on one model (Pi drops failed attempts from `messages`, so we count). */
  private errStreak: { key: ModelKey | null; count: number } = { key: null, count: 0 };
  /** Active failover: who failed, who took over, and the response count when it started. */
  private failoverState: { from: ModelKey; from_effort: Effort | null; to: ModelKey; at_responses: number } | null = null;
  routerOff = process.env.ROUTE_EXT_OFF === "1";

  readonly d: RouterDeps;
  constructor(d: RouterDeps) { this.d = d; }

  markCompaction(at_ms: number): void { this.lastCompactionMs = at_ms; }
  get compactionAt(): number | null { return this.lastCompactionMs; }

  keyOf = (provider: string, id: string): ModelKey | null => {
    for (const [k, m] of Object.entries(this.d.policy.models)) if (m.provider === provider && m.id === id) return k;
    return null;
  };

  private cacheFor(key: ModelKey, inp: RouteInput): CacheView {
    const m = this.d.policy.models[key]!;
    return cacheView({ messages: inp.messages, provider: m.provider, id: m.id, ttl_s: this.d.ttl_s[key] ?? 300, now_ms: inp.now_ms, last_compaction_ms: this.lastCompactionMs });
  }

  /** Prefix P, new tokens N and expected output O for spec/05. */
  sizes(messages: readonly Msg[]): { prefix: number; fresh: number; out: number } {
    const resp = responses(messages);
    const last = resp.at(-1);
    if (!last) {
      const chars = messages.reduce((s, m) => s + textOf((m as any).content).length, 0);
      return { prefix: 0, fresh: approxTokens(chars), out: DEFAULT_OUTPUT_TOKENS };
    }
    const prefix = last.usage.input + last.usage.cacheRead + last.usage.cacheWrite;
    const idx = messages.lastIndexOf(last);
    const after = messages.slice(idx + 1).reduce((s, m) => s + textOf((m as any).content).length, 0);
    const outs = resp.map((r) => r.usage.output).filter((x) => x > 0);
    const out = outs.length ? Math.round(outs.reduce((a, b) => a + b, 0) / outs.length) : DEFAULT_OUTPUT_TOKENS;
    return { prefix, fresh: last.usage.output + approxTokens(after), out };
  }

  async route(inp: RouteInput): Promise<RouteOutput> {
    const { policy, prices, config } = this.d;
    const features = computeFeatures(inp.messages, {
      reason: inp.reason, cwd: inp.cwd, keyOf: this.keyOf, contextTokens: inp.contextTokens,
      signatureProvider: "google",
    });
    const cur = features.current;
    const id = ++this.decisionId;

    // Provider-error bookkeeping (policy v0.2.0). Route mode only: baselines A and B just let Pi retry.
    let pe: ProviderErrorState | null = null;
    let fo: FailoverState | null = null;
    if (config.mode === "route") {
      const failedKey = inp.reason === "retry" && isProviderError(inp.failed) ? this.keyOf(inp.failed!.provider, inp.failed!.id) : null;
      if (failedKey) {
        this.errStreak = { key: failedKey, count: this.errStreak.key === failedKey ? this.errStreak.count + 1 : 1 };
        pe = { failed: failedKey, failed_effort: asEffort(inp.failed!.thinkingLevel), streak: this.errStreak.count, error: (inp.failed!.errorMessage ?? "").slice(0, 300) };
      } else if (inp.reason !== "direct") {
        this.errStreak = { key: null, count: 0 };
      }
      const nResp = responses(inp.messages).length;
      if (this.failoverState) fo = { from: this.failoverState.from, from_effort: this.failoverState.from_effort, to: this.failoverState.to, successes: Math.max(0, nResp - this.failoverState.at_responses) };
      features.provider_errors_in_row = pe?.streak ?? 0;
      features.in_failover = fo !== null;
      features.successes_since_failover = fo?.successes ?? 0;
    }

    // Baselines A and B: no engine, no gate, same trace pipeline.
    if (config.mode !== "route") {
      const key = config.mode === "pin_strong" ? "strong" : "cheap";
      const decision: Decision = { model: key, effort: "medium", policy_rule: "baseline.pin", considered: [], floor_applied: false, floor_overrode_ceiling: false, escalate_l2: false, floor_conflict: null };
      return this.finish(inp, id, features, null, decision, null, null, {}, null, null);
    }

    // Engine advice. Direct requests (compaction summaries, extension calls) stay where they are.
    let advice: Advice;
    if (pe) {
      // The engine is not asked on a provider-error retry: the question is availability, not quality.
      advice = { model: pe.failed, effort: pe.failed_effort ?? features.current_effort ?? "medium", confidence: 1, rationale: `provider error retry ${pe.streak}: engine not consulted` };
    } else if (inp.reason === "direct" && cur) {
      advice = { model: cur, effort: features.current_effort ?? "medium", confidence: 1, rationale: "direct request: stay" };
    } else {
      advice = await this.d.engine.advise(features, {
        taskText: taskText(inp.messages), recentTools: recentTools(inp.messages), signal: inp.signal,
      });
    }

    // Cache state and prices for staying and for each candidate.
    const cacheStay = cur ? this.cacheFor(cur, inp) : null;
    const { prefix, fresh, out } = this.sizes(inp.messages);
    const estimates: Record<ModelKey, Estimate> = {};
    const strongRec = prices.models.strong ?? Object.values(prices.models)[0]!;
    const unit = strongRec.base_input_usd_per_mtok / 1e6;
    const candCaches: Record<ModelKey, CacheView> = {};
    for (const k of policy.allowed_models) {
      if (k === cur || !prices.models[k]) continue;
      candCaches[k] = this.cacheFor(k, inp);
      if (!cur || !prices.models[cur]) continue;
      estimates[k] = price({
        prefix, fresh, out,
        stay: tokenPrice(prices.models[cur]!), cand: tokenPrice(prices.models[k]!),
        cacheStay, cacheCand: candCaches[k]!,
        horizon_calls: policy.switch_pricing.horizon_calls, margin_pct: policy.switch_pricing.margin_pct, unit_usd: unit,
      });
    }

    const gateInput: GateInput = { features, advice, cacheStay, estimates, contextWindows: this.d.contextWindows, routerOff: this.routerOff, providerError: pe, failover: fo };
    const decision = decide(gateInput, policy);

    // Failover state after the decision.
    if (decision.policy_rule === "retry.failover" && pe) {
      this.failoverState = { from: pe.failed, from_effort: pe.failed_effort, to: decision.model, at_responses: responses(inp.messages).length };
    } else if (this.failoverState && !pe && inp.reason !== "direct" &&
      (decision.policy_rule === "failover.return" || decision.considered.includes("failover.return") || decision.model !== this.failoverState.to)) {
      this.failoverState = null;  // returned, return blocked for good, or another rule moved away
    }
    return this.finish(inp, id, features, advice, decision, cacheStay, candCaches[decision.model] ?? null, estimates, pe, fo);
  }

  private finish(
    inp: RouteInput, id: number, features: Features, advice: Advice | null, decision: Decision,
    cacheStay: CacheView | null, cacheSwitch: CacheView | null, estimates: Record<ModelKey, Estimate>,
    pe: ProviderErrorState | null, fo: FailoverState | null,
  ): RouteOutput {
    const { policy, prices, config } = this.d;
    const cur = features.current;
    const to = policy.models[decision.model]!;
    // On a provider-error retry the model we move from is the one that failed (not in `messages`).
    const fromKey = pe ? pe.failed : cur;
    const switched = fromKey !== null && fromKey !== decision.model;
    const curM = fromKey ? policy.models[fromKey] : undefined;
    // Estimate shown in the record: for a switch, current -> chosen; when staying, current -> the
    // alternative the engine proposed (so "why not switch" is visible).
    const estKey = switched ? decision.model : advice && advice.model !== cur ? advice.model : Object.keys(estimates)[0];
    const task = taskText(inp.messages);
    const record: DecisionRecord = {
      type: "decision",
      schema: 1,
      run_id: config.run_id ?? this.d.sessionId,
      task_id: config.task_id,
      session_id: this.d.sessionId,
      decision_id: id,
      ts: new Date(inp.now_ms).toISOString(),
      level: "L1",
      reason: inp.reason,
      mode: config.mode,
      policy_version: policy.version,
      prices_as_of: prices.as_of,
      engine: {
        name: config.mode === "route" ? this.d.engine.name : "none",
        input: features,
        output: advice,
        ...(config.engine === "jev" && task ? { task_text_sha: createHash("sha256").update(task).digest("hex").slice(0, 16), task_text_head: task.slice(0, 200) } : {}),
      },
      policy_rule: decision.policy_rule,
      considered: decision.considered,
      floor_applied: decision.floor_applied,
      floor_overrode_ceiling: decision.floor_overrode_ceiling,
      floor_conflict: decision.floor_conflict,
      escalate_l2: decision.escalate_l2,
      from: curM ? { provider: curM.provider, model: curM.id, effort: pe ? pe.failed_effort : features.current_effort } : null,
      to: { provider: to.provider, model: to.id, effort: decision.effort },
      switched,
      cache: cacheFields(cacheStay, cacheSwitch, switched),
      est: (estKey && estimates[estKey]) || null,
      provider_error: pe,
      failover: fo,
      result: { stopReason: null, http_status: null, error_message: null },
      usage: null,
      outcome: { resolved: null, tests_passed: null, task_wall_s: null },
    };
    this.d.writer.begin(record);
    return { key: decision.model, effort: decision.effort, decision, record };
  }
}

function asEffort(e: unknown): Effort | null { return e === "low" || e === "medium" || e === "high" ? e : null; }

/** Count of assistant responses per model key, for receipts. */
export function modelMix(messages: readonly Msg[], keyOf: (p: string, id: string) => ModelKey | null): Record<string, number> {
  const mix: Record<string, number> = {};
  for (const m of messages) if (isAssistant(m)) { const k = keyOf(m.provider, m.model) ?? `${m.provider}/${m.model}`; mix[k] = (mix[k] ?? 0) + 1; }
  return mix;
}

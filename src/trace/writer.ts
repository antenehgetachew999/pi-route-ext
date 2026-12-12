// TraceWriter + UsageReconciler (spec/04, R3, R8).
// A decision record is built before the call (inputs, rule, estimates) and kept pending; the
// UsageReconciler fills the provider-reported usage when the assistant message ends, then the
// record is written as exactly ONE JSONL line. A record whose call never reports back (abort,
// crash in the provider) is flushed with usage null at the next decision or at settle/shutdown.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { CacheView, Estimate, Features, Advice, FailoverState, ProviderErrorState } from "../types.ts";

export interface ModelRef { provider: string; model: string; effort: string | null }

export interface UsageFields {
  input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number; reasoning: number;
  cost_total: number; totalFromProvider: boolean; latency_ms: number;
}

export interface DecisionRecord {
  type: "decision";
  schema: 1;
  run_id: string;
  task_id: string | null;
  session_id: string;
  decision_id: number;
  ts: string;
  level: "L1" | "L2";
  reason: string;
  mode: string;
  policy_version: string;
  prices_as_of: string;
  engine: { name: string; input: Features | Record<string, unknown>; output: Advice | null; task_text_sha?: string; task_text_head?: string };
  policy_rule: string;
  considered: string[];
  floor_applied: boolean;
  floor_overrode_ceiling: boolean;
  floor_conflict: string | null;
  escalate_l2: boolean;
  from: ModelRef | null;
  to: ModelRef;
  switched: boolean;
  cache: { state_stay: "warm" | "cold" | null; state_switch: "warm" | "cold" | null; idle_s: number | null; ttl_s: number | null; last_request_start: string | null; compaction_since: boolean; stale_prefix: boolean };
  est: Estimate | null;
  /** Policy v0.2.0: set on a provider-error retry (model that failed, streak, error text). */
  provider_error?: ProviderErrorState | null;
  /** v0.2.2: key that paid for this call, as provider#number (never the key itself); null without a pool. */
  key?: string | null;
  /** Policy v0.2.0: failover in effect when this decision was made. */
  failover?: FailoverState | null;
  result: { stopReason: string | null; http_status: number | null; error_message: string | null };
  usage: UsageFields | null;
  outcome: { resolved: boolean | null; tests_passed: boolean | null; task_wall_s: number | null };
}

export type OtherRecord = { type: "plugin_loaded" | "compaction" | "router_off" | "router_on" | "receipt" | "error" | "key_recovery"; [k: string]: unknown };

export function cacheFields(stay: CacheView | null, sw: CacheView | null, switched: boolean): DecisionRecord["cache"] {
  const c = stay ?? sw;
  return {
    state_stay: stay ? (stay.warm ? "warm" : "cold") : null,
    state_switch: switched && sw ? (sw.warm ? "warm" : "cold") : null,
    idle_s: c?.idle_s ?? null,
    ttl_s: c?.ttl_s ?? null,
    last_request_start: c?.last_request_start ?? null,
    compaction_since: c?.compaction_since ?? false,
    stale_prefix: c?.stale_prefix ?? false,
  };
}

/** Pi's AssistantMessage, structurally. */
export interface AssistantLike {
  provider: string; model: string; stopReason: string; errorMessage?: string; durationMs?: number;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h?: number; reasoning?: number; cost?: { total?: number; totalFromProvider?: boolean } };
}

export function usageFields(m: AssistantLike): UsageFields | null {
  const u = m.usage;
  if (!u) return null;
  return {
    input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0,
    cacheWrite1h: u.cacheWrite1h ?? 0, reasoning: u.reasoning ?? 0,
    cost_total: u.cost?.total ?? 0, totalFromProvider: u.cost?.totalFromProvider ?? false, latency_ms: m.durationMs ?? 0,
  };
}

/** HTTP status from a provider error text such as "400 INVALID_ARGUMENT: ..." (best effort). */
export function httpStatusOf(m: AssistantLike): number | null {
  if (m.stopReason !== "error") return 200;
  const s = /\b([45]\d\d)\b/.exec(m.errorMessage ?? "");
  return s ? Number(s[1]) : null;
}

export class TraceWriter {
  private pending: DecisionRecord[] = [];
  /** Completed decisions this session, newest last (feeds /route and the receipt). */
  readonly done: DecisionRecord[] = [];

  readonly file: string;

  constructor(file: string) {
    this.file = file;
    mkdirSync(dirname(file), { recursive: true });
  }

  private append(rec: object): void {
    appendFileSync(this.file, JSON.stringify(rec) + "\n");
  }

  write(rec: OtherRecord): void {
    this.append({ ts: new Date().toISOString(), ...rec });
  }

  /** Before the call: keep the record until its usage arrives. Flushes older pending records first. */
  begin(rec: DecisionRecord): void {
    this.flushPending("superseded");
    this.pending.push(rec);
  }

  /** Write a record that will not get provider usage (L2 records carry their own usage). */
  complete(rec: DecisionRecord): void {
    this.append(rec);
    this.done.push(rec);
  }

  /** UsageReconciler: fill reported usage into the pending record for this model, then write it. */
  reconcile(m: AssistantLike): DecisionRecord | null {
    const i = this.pending.findIndex((r) => r.to.provider === m.provider && r.to.model === m.model);
    if (i < 0) return null;
    const rec = this.pending.splice(i, 1)[0]!;
    rec.usage = usageFields(m);
    rec.result = { stopReason: m.stopReason, http_status: httpStatusOf(m), error_message: m.errorMessage ?? null };
    this.append(rec);
    this.done.push(rec);
    return rec;
  }

  /** Write pending records without usage (the call never reported back). */
  flushPending(why: string): void {
    for (const rec of this.pending.splice(0)) {
      rec.result = { stopReason: null, http_status: null, error_message: `no usage reported (${why})` };
      this.append(rec);
      this.done.push(rec);
    }
  }
}

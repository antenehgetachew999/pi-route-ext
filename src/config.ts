// Loads config/route-ext.yaml (runtime switches), policy/policy.yaml and policy/prices.json.
// Engines never call this module for the policy: index.ts passes the policy to the gate only (R1).
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { evaluate } from "./policy/expr.ts";
import type { Policy, PriceRecord, Prices } from "./types.ts";

/** Repository root of route-ext (the folder that holds src/, policy/, config/). */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface RouterConfig {
  engine: "rules" | "jev";
  mode: "route" | "pin_strong" | "pin_cheap";
  policy_file: string;
  prices_file: string;
  trace_dir: string;
  receipt_dir: string;
  run_id: string | null;
  task_id: string | null;
  jev: {
    classifier: string;
    fallback_classifier: string;
    every_n_turns: number;
    include_task_text: boolean;
    task_text_chars: number;
    timeout_ms: number;
  };
  delegate: { timeout_s: number };
}

function fromPackage(p: string): string {
  return isAbsolute(p) ? p : resolve(PACKAGE_ROOT, p);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, file = fromPackage("config/route-ext.yaml")): RouterConfig {
  const raw = parseYaml(readFileSync(file, "utf8")) ?? {};
  const jev = raw.jev ?? {};
  const cfg: RouterConfig = {
    engine: (env.ROUTE_EXT_ENGINE ?? raw.engine ?? "rules") as RouterConfig["engine"],
    mode: (env.ROUTE_EXT_MODE ?? raw.mode ?? "route") as RouterConfig["mode"],
    policy_file: fromPackage(env.ROUTE_EXT_POLICY ?? raw.policy_file ?? "policy/policy.yaml"),
    prices_file: fromPackage(env.ROUTE_EXT_PRICES ?? raw.prices_file ?? "policy/prices.json"),
    trace_dir: env.ROUTE_EXT_TRACE_DIR ?? raw.trace_dir ?? ".route-ext/traces",
    receipt_dir: env.ROUTE_EXT_RECEIPT_DIR ?? raw.receipt_dir ?? ".route-ext/runs",
    run_id: env.ROUTE_EXT_RUN_ID ?? null,
    task_id: env.ROUTE_EXT_TASK_ID ?? null,
    jev: {
      classifier: env.ROUTE_EXT_JEV_CLASSIFIER ?? jev.classifier ?? "openrouter/~typesafe/jev-latest",
      fallback_classifier: jev.fallback_classifier ?? "typesafe/jev-latest",
      every_n_turns: Number(jev.every_n_turns ?? 3),
      include_task_text: env.ROUTE_EXT_JEV_TASK_TEXT ? env.ROUTE_EXT_JEV_TASK_TEXT === "1" : jev.include_task_text !== false,
      task_text_chars: Number(jev.task_text_chars ?? 4000),
      timeout_ms: Number(jev.timeout_ms ?? 8000),
    },
    delegate: { timeout_s: Number(raw.delegate?.timeout_s ?? 900) },
  };
  if (!["rules", "jev"].includes(cfg.engine)) throw new Error(`route-ext: unknown engine '${cfg.engine}'`);
  if (!["route", "pin_strong", "pin_cheap"].includes(cfg.mode)) throw new Error(`route-ext: unknown mode '${cfg.mode}'`);
  return cfg;
}

/** Every variable a policy expression may use, with neutral values. Used to validate policy.yaml at load. */
export function sampleRuleVars(): Record<string, unknown> {
  return {
    failed_commands_in_row: 0, failing_test_runs_after_edit: 0, same_region_edits_last_10: 0,
    turns_without_progress: 0, progress_turns_in_row: 0, turns_since_switch: 0, context_tokens: 0,
    cache_warm: false, cold_cache: true, breakeven_met: false, router_off: false,
    non_google_tool_calls_in_history: false, candidate_context_window: 0,
    candidate: { provider: "", id: "", tier: 0, contextWindow: 0 },
    provider_errors_in_row: 0, in_failover: false, successes_since_failover: 0, forward_turns_last_6: 0,
  };
}

export function providerConstants(policy: Pick<Policy, "models">): Set<string> {
  return new Set(Object.values(policy.models).map((m) => m.provider));
}

export function loadPolicy(file: string): Policy {
  return validatePolicy(parseYaml(readFileSync(file, "utf8")));
}

export function validatePolicy(raw: any): Policy {
  const fail = (msg: string): never => { throw new Error(`policy.yaml: ${msg}`); };
  if (!raw || typeof raw !== "object") fail("empty");
  if (typeof raw.version !== "string") fail("version must be a quoted string");
  if (!raw.models || typeof raw.models !== "object") fail("models missing");
  for (const [k, m] of Object.entries<any>(raw.models)) {
    if (!m.provider || !m.id || typeof m.tier !== "number") fail(`model '${k}' needs provider, id, tier`);
  }
  for (const k of raw.allowed_models ?? []) if (!raw.models[k]) fail(`allowed model '${k}' is not in models`);
  if (!raw.models[raw.pinned_default]) fail(`pinned_default '${raw.pinned_default}' is not in models`);
  const policy: Policy = {
    version: raw.version,
    models: raw.models,
    allowed_models: raw.allowed_models ?? Object.keys(raw.models),
    pinned_default: raw.pinned_default,
    cost_ceiling_usd_per_task: Number(raw.cost_ceiling_usd_per_task ?? Infinity),
    latency_target_ms_per_call: Number(raw.latency_target_ms_per_call ?? Infinity),
    floors: raw.floors ?? [],
    step_up: raw.step_up ?? [],
    step_down: raw.step_down ?? [],
    no_switch: raw.no_switch ?? [],
    provider_errors: raw.provider_errors ?? [],
    switch_pricing: {
      horizon_calls: Number(raw.switch_pricing?.horizon_calls ?? 6),
      margin_pct: Number(raw.switch_pricing?.margin_pct ?? 10),
    },
  };
  const ids = new Set<string>();
  const vars = sampleRuleVars();
  const consts = providerConstants(policy);
  for (const r of [...policy.step_up, ...policy.step_down, ...policy.no_switch, ...policy.provider_errors]) {
    if (!r.id || !r.when) fail(`rule without id or when: ${JSON.stringify(r)}`);
    if (ids.has(r.id)) fail(`duplicate rule id ${r.id}`);
    ids.add(r.id);
    evaluate(r.when, vars, consts);
    if (r.requires) evaluate(r.requires, vars, consts);
  }
  const PE_IDS = ["retry.stay", "retry.failover", "failover.return"];
  for (const r of policy.provider_errors) if (!PE_IDS.includes(r.id)) fail(`provider_errors: unknown rule id ${r.id} (allowed: ${PE_IDS.join(", ")})`);
  for (const f of policy.floors) {
    if (!f.id || !f.glob || typeof f.min_tier !== "number") fail(`floor needs id, glob, min_tier: ${JSON.stringify(f)}`);
    if (ids.has(f.id)) fail(`duplicate rule id ${f.id}`);
    ids.add(f.id);
  }
  return policy;
}

export function loadPrices(file: string): Prices {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const models: Record<string, PriceRecord> = {};
  for (const [k, m] of Object.entries<any>(raw.models ?? {})) {
    models[k] = {
      provider: m.provider,
      id: m.id,
      base_input_usd_per_mtok: Number(m.base_input_usd_per_mtok),
      output_usd_per_mtok: Number(m.output_usd_per_mtok),
      cache_read_multiplier: Number(m.cache_read_multiplier ?? 1),
      cache_write_multiplier: Number(m.cache_write_multiplier ?? m.cache_write_multiplier_5m ?? 1),
      cache_lifetime_s: Number(m.cache_lifetime_s ?? 300),
      ...(m.reference ? { reference: {
        input_usd_per_mtok: Number(m.reference.input_usd_per_mtok), output_usd_per_mtok: Number(m.reference.output_usd_per_mtok),
        source: m.reference.source, checked: m.reference.checked,
      } } : {}),
    };
  }
  return { as_of: String(raw.as_of ?? "unknown"), models };
}

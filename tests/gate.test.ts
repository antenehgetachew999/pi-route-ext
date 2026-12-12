// PolicyGate: evaluation order, floors last (R1b, A4), no-switch rules, ceilings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clampToFloors, decide, floorMatches } from "../src/policy/gate.ts";
import type { Advice, CacheView, Decision, Estimate, Features, GateInput } from "../src/types.ts";
import { policy } from "./helpers.ts";

const P = policy();

function features(over: Partial<Features> = {}): Features {
  return {
    reason: "continuation", turn_index: 10, current: "strong", current_effort: "medium", context_tokens: 30_000,
    touched_paths: ["src/a.py"], failed_commands_in_row: 0, failing_test_runs_after_edit: 0, same_region_edits_last_10: 0,
    turns_without_progress: 0, progress_turns_in_row: 0, forward_turns_last_6: 3, turns_since_switch: 10, non_google_tool_calls_in_history: false,
    task_cost_usd: 0.1, mean_latency_ms: 2000, ...over,
  };
}
const warm: CacheView = { warm: true, idle_s: 9, ttl_s: 300, last_request_start: null, covered: 30_000, compaction_since: false, stale_prefix: false };
const cold: CacheView = { ...warm, warm: false, covered: 0, idle_s: 400 };
const est = (over: Partial<Estimate> = {}): Estimate => ({
  prefix_tokens: 30_000, new_tokens: 500, output_tokens: 300, stay_cost_usd: 0.003, switch_cost_usd: 0, stay_token_eq: 4000, switch_token_eq: 0,
  breakeven_calls: 0, horizon_calls: 6, breakeven_met: true, ...over,
});
const advice = (model: string, effort: any = "low"): Advice => ({ model, effort, confidence: 0.8, rationale: "test" });
function input(f: Partial<Features>, a: Advice, o: Partial<GateInput> = {}): GateInput {
  const cur = f.current === undefined ? "strong" : f.current;
  const other = cur === "strong" ? "cheap" : "strong";
  return { features: features(f), advice: a, cacheStay: warm, estimates: { [other]: est() }, contextWindows: { strong: 1_048_576, cheap: 1_000_000 }, routerOff: false, ...o };
}

test("R1b: engine says cheap on a payments/ task -> strong (floor clamps last)", () => {
  const d = decide(input({ touched_paths: ["payments/ledger.py"], progress_turns_in_row: 6 }, advice("cheap")), P);
  assert.equal(d.model, "strong");
  assert.equal(d.floor_applied, true);
  assert.equal(d.policy_rule, "floor.payments");
});

test("floors match nested folders and never come from prompt text", () => {
  assert.equal(floorMatches("payments/**", "payments/x.py"), true);
  assert.equal(floorMatches("payments/**", "src/payments/x.py"), true);
  assert.equal(floorMatches("auth/**", "auth"), true);
  assert.equal(floorMatches("auth/**", "src/oauth_client.py"), false);
  assert.equal(floorMatches("payments/**", "docs/paymentsguide.md"), false);
});

test("first request: engine advice, then floors", () => {
  const d = decide(input({ current: null, turn_index: 0, turns_since_switch: 0 }, advice("cheap")), P);
  assert.equal(d.model, "cheap");
  assert.equal(d.policy_rule, "engine.advice");
  const f = decide(input({ current: null, touched_paths: ["auth/login.py"] }, advice("cheap")), P);
  assert.equal(f.model, "strong");
  assert.equal(f.floor_applied, true);
});

test("step-down needs the step_down rule: 5 progress turns AND 6 since switch AND cold-or-breakeven", () => {
  const ok = decide(input({ progress_turns_in_row: 5, turns_since_switch: 6 }, advice("cheap")), P);
  assert.equal(ok.model, "cheap");
  assert.equal(ok.policy_rule, "stepdown.progress");
  const early = decide(input({ progress_turns_in_row: 4, turns_since_switch: 6 }, advice("cheap")), P);
  assert.equal(early.model, "strong");
  assert.equal(early.policy_rule, "stay");
  assert.ok(early.considered.includes("engine.advice(lower)"));
  // Policy 0.3.0: clean turns that only read files are not enough; real progress is required.
  const readsOnly = decide(input({ progress_turns_in_row: 14, forward_turns_last_6: 1, turns_since_switch: 17 }, advice("cheap")), P);
  assert.equal(readsOnly.model, "strong", "one edit after 13 read-only turns must not step down (tuning run wtforms)");
  assert.equal(early.effort, "medium", "a refused step-down keeps the current effort, not the advised one");
});

test("noswitch.warm_cache blocks a step-down that does not pay back while warm", () => {
  const d = decide(input({ progress_turns_in_row: 6, turns_since_switch: 8 }, advice("cheap"), { estimates: { cheap: est({ breakeven_met: false, breakeven_calls: 9 }) } }), P);
  assert.equal(d.model, "strong");
  // stepdown.progress itself requires cold_cache or breakeven_met, so the step-down never qualifies here.
  assert.equal(d.policy_rule, "stay");
});

test("cold cache allows a step-down even when break-even is not met", () => {
  const d = decide(input({ progress_turns_in_row: 6, turns_since_switch: 8 }, advice("cheap"), { cacheStay: cold, estimates: { cheap: est({ breakeven_met: false, breakeven_calls: 9 }) } }), P);
  assert.equal(d.model, "cheap");
});

test("step-up rules fire on run signals and raise effort", () => {
  const d = decide(input({ current: "cheap", failing_test_runs_after_edit: 2 }, advice("cheap")), P);
  assert.equal(d.model, "strong");
  assert.equal(d.policy_rule, "stepup.failing_tests");
  assert.equal(d.effort, "high");
});

test("min dwell blocks a switch within 3 turns (S5 guard)", () => {
  const d = decide(input({ current: "cheap", failed_commands_in_row: 2, turns_since_switch: 2 }, advice("strong")), P);
  assert.equal(d.model, "cheap");
  assert.equal(d.policy_rule, "noswitch.min_dwell");
});

test("S3 guard: no L1 step-up back to Gemini after non-Gemini tool calls; escalate via L2", () => {
  const d = decide(input({ current: "cheap", failing_test_runs_after_edit: 2, non_google_tool_calls_in_history: true }, advice("strong")), P);
  assert.equal(d.model, "cheap");
  assert.equal(d.policy_rule, "noswitch.incompatible_history");
  assert.equal(d.escalate_l2, true);
});

test("cost ceiling stops step-ups; a floor still overrides the ceiling and says so", () => {
  const c = decide(input({ current: "cheap", failing_test_runs_after_edit: 2, task_cost_usd: 6 }, advice("strong")), P);
  assert.equal(c.model, "cheap");
  assert.equal(c.policy_rule, "ceiling.cost");
  const f = decide(input({ current: "cheap", failing_test_runs_after_edit: 2, task_cost_usd: 6, touched_paths: ["auth/x.py"] }, advice("strong")), P);
  assert.equal(f.model, "strong");
  assert.equal(f.floor_applied, true);
  assert.equal(f.floor_overrode_ceiling, true);
});

test("floor that conflicts with incompatible history: floor wins and the record flags it", () => {
  const d = decide(input({ current: "cheap", touched_paths: ["payments/x.py"], non_google_tool_calls_in_history: true }, advice("cheap")), P);
  assert.equal(d.model, "strong");
  assert.equal(d.floor_conflict, "noswitch.incompatible_history");
});

test("router off pins the default model", () => {
  const d = decide(input({ current: "cheap" }, advice("cheap"), { routerOff: true }), P);
  assert.equal(d.model, "strong");
  assert.equal(d.policy_rule, "noswitch.pinned");
});

test("advice for a model outside allowed_models is ignored", () => {
  const d = decide(input({}, advice("frontier-x")), P);
  assert.equal(d.model, "strong");
  assert.ok(d.considered.includes("policy.allowed_models"));
});

test("clampToFloors never lowers a decision", () => {
  const d: Decision = { model: "strong", effort: "high", policy_rule: "engine.advice", considered: [], floor_applied: false, floor_overrode_ceiling: false, escalate_l2: false, floor_conflict: null };
  assert.deepEqual(clampToFloors(d, ["README.md"], P), d);
});

test("property: whatever the engine advises, nothing below the floor leaves the gate", () => {
  const models = ["cheap", "strong", "bogus"];
  for (const m of models) for (const cur of ["cheap", "strong", null]) for (const off of [false, true]) {
    const d = decide(input({ current: cur as any, touched_paths: ["x/payments/y.py"], progress_turns_in_row: 9, turns_since_switch: 9 }, advice(m), { routerOff: off, cacheStay: cold }), P);
    assert.equal(P.models[d.model]!.tier >= 3, true, `advice ${m}, current ${cur}, off ${off} -> ${d.model}`);
  }
});

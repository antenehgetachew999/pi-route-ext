// Router end to end without Pi: R3 (switch priced before, usage after), R8 (one record per decision),
// receipts (R7), baselines, and S3/S5 behaviour over whole conversations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { RulesEngine } from "../src/engines/rules.ts";
import { Router } from "../src/router.ts";
import { TraceWriter } from "../src/trace/writer.ts";
import { buildReceipt, explain } from "../src/ui/receipt.ts";
import { CHEAP, Convo, STRONG, policy, prices, readJsonl, testConfig, tmpDir } from "./helpers.ts";

function mk(over = {}) {
  const w = new TraceWriter(join(tmpDir(), "t.jsonl"));
  const r = new Router({ policy: policy(), prices: prices(), config: testConfig(over), engine: new RulesEngine(), writer: w, sessionId: "s", contextWindows: { strong: 1_048_576, cheap: 1_000_000 }, ttl_s: { strong: 300, cheap: 300 } });
  return { w, r };
}

test("R3/R8: every decision (including stay) is one JSONL line with estimates before and usage after", async () => {
  const { w, r } = mk();
  const c = new Convo().user("x");
  const d1 = await r.route({ reason: "user", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(d1.key, "strong");
  c.turn(STRONG, [{ name: "read", args: { path: "a.py" } }], { prefix: 20_000 });
  w.reconcile(c.msgs.findLast((m) => m.role === "assistant") as any);
  const d2 = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  c.turn(STRONG, [], { prefix: 21_000, cacheRead: 19_000 });
  w.reconcile(c.msgs.findLast((m) => m.role === "assistant") as any);
  const lines = readJsonl(w.file);
  assert.equal(lines.length, 2);
  for (const l of lines) {
    for (const k of ["schema", "run_id", "decision_id", "ts", "level", "reason", "policy_version", "engine", "policy_rule", "floor_applied", "from", "to", "switched", "cache", "est", "result", "usage", "outcome"]) assert.ok(k in l, `missing ${k}`);
  }
  assert.equal(lines[1].usage.cacheRead, 19_000);
  assert.ok(lines[1].est, "estimate present on a continuation decision");
  assert.equal(typeof lines[1].est.stay_cost_usd, "number");
  assert.equal(typeof lines[1].est.switch_cost_usd, "number");
  assert.equal(d2.record.decision_id, 2);
});

test("a step-down after steady progress is priced and recorded as a switch", async () => {
  const { w, r } = mk();
  const c = new Convo().user("x");
  // Forward progress: successful edits to different files (reads alone are exploration, not progress).
  for (let i = 0; i < 7; i++) c.turn(STRONG, [{ name: "edit", args: { path: `f${i}.py` } }], { prefix: 20_000 + i * 500, cacheRead: i ? 19_000 : 0 });
  const d = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(d.key, "cheap");
  assert.equal(d.record.switched, true);
  assert.equal(d.record.policy_rule, "stepdown.progress");
  assert.ok(d.record.est && d.record.est.breakeven_met);
  assert.match(explain(d.record), /switched gemini-4-hydrogen -> nvidia/);
  w.flushPending("test");
});

test("policy 0.3.0: a long read-only exploration followed by one edit does not step down (tuning run wtforms)", async () => {
  const { r, w } = mk();
  const c = new Convo().user("x");
  for (let i = 0; i < 16; i++) c.turn(STRONG, [{ name: "read", args: { path: `f${i}.py` } }], { prefix: 20_000 + i * 500, cacheRead: i ? 19_000 : 0 });
  c.turn(STRONG, [{ name: "edit", args: { path: "a.py" } }]);
  const d = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(d.key, "strong");
  assert.equal(d.record.engine.input.forward_turns_last_6, 1);
  w.flushPending("test");
});

test("S3 over a whole conversation: after cheap tool calls, failing tests do not send L1 back to Gemini", async () => {
  const { r } = mk();
  const c = new Convo().user("x");
  for (let i = 0; i < 6; i++) c.turn(STRONG, [{ name: "read", args: { path: `f${i}` } }]);
  c.turn(CHEAP, [{ name: "edit", args: { path: "a.py" } }]);
  c.turn(CHEAP, [{ name: "bash", args: { command: "pytest" }, isError: true }]);
  c.turn(CHEAP, [{ name: "edit", args: { path: "a.py" } }]);
  c.turn(CHEAP, [{ name: "bash", args: { command: "pytest" }, isError: true }]);
  const d = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(d.key, "cheap");
  assert.equal(d.record.policy_rule, "noswitch.incompatible_history");
  assert.equal(d.record.escalate_l2, true);
});

test("exploration on the strong model does not step down and does not raise effort", async () => {
  const { w, r } = mk();
  const c = new Convo().user("x");
  for (let i = 0; i < 7; i++) c.turn(STRONG, [{ name: "read", args: { path: `f${i}.py` } }]);
  const d = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(d.key, "strong");
  assert.equal(d.record.policy_rule, "stepup.no_progress");
  assert.notEqual(d.effort, "high");
  w.flushPending("test");
});

test("baselines A and B pin the model, skip engine and gate, and still trace", async () => {
  for (const [mode, key] of [["pin_strong", "strong"], ["pin_cheap", "cheap"]] as const) {
    const { w, r } = mk({ mode });
    const c = new Convo().user("x").turn(STRONG, [{ name: "read", args: { path: "payments/x.py" } }]);
    const d = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
    assert.equal(d.key, key);
    assert.equal(d.record.policy_rule, "baseline.pin");
    assert.equal(d.record.engine.name, "none");
    w.flushPending("test");
  }
});

test("a call that never reports usage is still written once (flush), never twice", async () => {
  const { w, r } = mk();
  const c = new Convo().user("x");
  await r.route({ reason: "user", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t + 1000 });
  w.flushPending("settled");
  const lines = readJsonl(w.file);
  assert.equal(lines.length, 2);
  assert.match(lines[0].result.error_message, /superseded/);
});

test("R7 receipt: model mix, cost, cache hit rate and the labelled ESTIMATE of staying pinned", async () => {
  const { w, r } = mk();
  const c = new Convo().user("x");
  for (let i = 0; i < 3; i++) {
    await r.route({ reason: i ? "continuation" : "user", messages: c.msgs, cwd: "/repo", now_ms: c.t });
    c.turn(STRONG, [], { prefix: 10_000, cacheRead: i ? 9_000 : 0, cost: 0.002 });
    w.reconcile(c.msgs.findLast((m) => m.role === "assistant") as any);
  }
  const rc = buildReceipt(w.done, prices(), false);
  assert.equal(rc.decisions, 3);
  assert.equal(rc.model_mix["gemini-4-hydrogen"], 3);
  assert.equal(rc.cost_usd, 0.006);
  assert.equal(rc.cache_hit_rate, 0.6);
  assert.equal(rc.est_label, "ESTIMATE");
  assert.ok(rc.est_cost_pinned_strong_usd > 0);
});

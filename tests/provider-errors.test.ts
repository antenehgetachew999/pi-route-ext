// Policy v0.2.0 provider-error rules (spec/CHANGELOG v0.2.1): retry.stay -> retry.failover -> failover.return.
// Pi drops a failed attempt from `messages` and passes it as request.failed; the router counts errors in a row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { validatePolicy } from "../src/config.ts";
import { RulesEngine } from "../src/engines/rules.ts";
import { Router, isProviderError, type FailedAttempt } from "../src/router.ts";
import { TraceWriter } from "../src/trace/writer.ts";
import { replayRecord } from "../scripts/replay.ts";
import type { DecisionEngine, Features } from "../src/types.ts";
import { CHEAP, Convo, STRONG, policy, prices, readJsonl, testConfig, tmpDir } from "./helpers.ts";

const E503 = "503 This model is currently experiencing high demand. Please try again later.";
const failedOn = (who: { provider: string; model: string }, msg = E503, effort = "medium"): FailedAttempt =>
  ({ provider: who.provider, id: who.model, thinkingLevel: effort, stopReason: "error", errorMessage: msg });

class CountingEngine implements DecisionEngine {
  readonly name = "rules";
  calls = 0;
  private inner = new RulesEngine();
  advise(f: Features) { this.calls++; return this.inner.advise(f); }
}

function mk(over = {}) {
  const w = new TraceWriter(join(tmpDir(), "t.jsonl"));
  const engine = new CountingEngine();
  const r = new Router({ policy: policy(), prices: prices(), config: testConfig(over), engine, writer: w, sessionId: "s", contextWindows: { strong: 1_048_576, cheap: 1_000_000 }, ttl_s: { strong: 300, cheap: 300 } });
  return { w, r, engine };
}

/** A conversation that has settled on the strong model (no switch rule fires on the next request). */
function onStrong(paths: string[] = ["a.py"]) {
  const c = new Convo().user("fix the bug");
  for (const p of paths) c.turn(STRONG, [{ name: "read", args: { path: p } }]);
  return c;
}

test("isProviderError: 5xx, 429, overload and dropped connections count; context overflow and 400 do not", () => {
  for (const m of [E503, "429 RESOURCE_EXHAUSTED", "500 Internal error", "Request timed out", "fetch failed", "socket hang up", "upstream connect error: connection reset"]) {
    assert.ok(isProviderError({ provider: "google", id: "x", stopReason: "error", errorMessage: m }), m);
  }
  for (const m of ["400 Function call is missing a thought_signature", "prompt is too long: 1200000 tokens > 1048576 maximum", "Your input exceeds the context window"]) {
    assert.ok(!isProviderError({ provider: "google", id: "x", stopReason: "error", errorMessage: m }), m);
  }
  assert.ok(!isProviderError({ provider: "google", id: "x", stopReason: "aborted", errorMessage: E503 }), "user abort");
  assert.ok(!isProviderError(null));
});

test("retry.stay twice, then retry.failover on the third error in a row; the engine is not asked", async () => {
  const { r, engine, w } = mk();
  const c = onStrong(["a.py", "b.py"]);
  const before = engine.calls;
  const d1 = await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  const d2 = await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  const d3 = await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  assert.deepEqual([d1.key, d2.key, d3.key], ["strong", "strong", "cheap"]);
  assert.deepEqual([d1.record.policy_rule, d2.record.policy_rule, d3.record.policy_rule], ["retry.stay", "retry.stay", "retry.failover"]);
  assert.equal(engine.calls, before, "engine not consulted on provider-error retries");
  assert.equal(d1.record.provider_error?.streak, 1);
  assert.equal(d3.record.provider_error?.streak, 3);
  assert.equal(d3.record.switched, true, "failover is a recorded switch");
  assert.ok(d3.record.est, "failover is priced before it happens (R3)");
  assert.equal(d3.effort, "medium", "failover keeps the effort of the failed attempt");
  w.flushPending("test");
});

test("a successful request resets the error count", async () => {
  const { r } = mk();
  const c = onStrong(["a.py", "b.py"]);
  await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  c.turn(STRONG, [{ name: "read", args: { path: "c.py" } }]);
  await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  const d = await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  assert.equal(d.record.policy_rule, "retry.stay");
  assert.equal(d.record.provider_error?.streak, 1);
});

test("non-provider errors (400 thought_signature) do not count and use the normal flow", async () => {
  const { r, engine } = mk();
  const c = onStrong(["a.py", "b.py"]);
  const before = engine.calls;
  const d = await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG, "400 Function call is missing a thought_signature") });
  assert.notEqual(d.record.policy_rule, "retry.stay");
  assert.equal(d.record.provider_error, null);
  assert.equal(engine.calls, before + 1, "normal flow asks the engine");
});

test("failover.return after 2 good answers on the fallback (text-only answers keep Gemini's history valid)", async () => {
  const { r } = mk();
  const c = onStrong(["a.py", "b.py"]);
  for (let i = 0; i < 3; i++) await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  c.turn(CHEAP, []);
  const hold = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(hold.key, "cheap", "one good answer: still on the fallback");
  assert.equal(hold.record.failover?.successes, 1);
  c.turn(CHEAP, []);
  const back = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(back.key, "strong");
  assert.equal(back.record.policy_rule, "failover.return");
  assert.equal(back.record.switched, true);
  c.turn(STRONG, []);
  const after = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(after.record.failover, null, "failover over after the return");
});

test("failover.return blocked by incompatible history: stay on the fallback, escalate_l2, failover ends", async () => {
  const { r } = mk();
  const c = onStrong(["a.py", "b.py"]);
  for (let i = 0; i < 3; i++) await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  c.turn(CHEAP, [{ name: "edit", args: { path: "a.py" } }]);
  c.turn(CHEAP, [{ name: "edit", args: { path: "b.py" } }]);
  const d = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(d.key, "cheap");
  assert.equal(d.record.policy_rule, "noswitch.incompatible_history");
  assert.ok(d.record.considered.includes("failover.return"));
  assert.equal(d.record.escalate_l2, true);
  c.turn(CHEAP, []);
  const next = await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  assert.equal(next.record.failover, null);
});

test("floors win: under payments/ a failover to the cheap model is clamped back to strong", async () => {
  const { r } = mk();
  const c = onStrong(["payments/charge.py", "b.py"]);
  for (let i = 0; i < 2; i++) await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  const d = await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  assert.equal(d.key, "strong");
  assert.equal(d.record.policy_rule, "floor.payments");
  assert.equal(d.record.floor_applied, true);
  assert.ok(d.record.considered.includes("retry.failover"));
});

test("baselines A and B never fail over: Pi just retries the pinned model", async () => {
  for (const [mode, key] of [["pin_strong", "strong"], ["pin_cheap", "cheap"]] as const) {
    const { r } = mk({ mode });
    const c = new Convo().user("x");
    for (let i = 0; i < 5; i++) {
      const d = await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(key === "strong" ? STRONG : CHEAP) });
      assert.equal(d.key, key);
      assert.equal(d.record.policy_rule, "baseline.pin");
      assert.equal(d.record.provider_error, null);
    }
  }
});

test("replay reproduces provider-error decisions from the trace", async () => {
  const { r, w } = mk();
  const c = onStrong(["a.py", "b.py"]);
  for (let i = 0; i < 3; i++) {
    await r.route({ reason: "retry", messages: c.msgs, cwd: "/repo", now_ms: c.t, failed: failedOn(STRONG) });
  }
  w.flushPending("test");
  const recs = readJsonl(w.file).filter((x) => x.type === "decision");
  assert.equal(recs.length, 3);
  for (const rec of recs) {
    const out = replayRecord(rec, policy())!;
    assert.deepEqual(out.new, out.old, `decision ${rec.decision_id}`);
  }
});

test("policy validation: provider_errors accepts only its three rule ids", () => {
  const raw = { version: "x", models: { strong: { provider: "google", id: "g", tier: 3 } }, pinned_default: "strong", provider_errors: [{ id: "retry.bogus", when: "provider_errors_in_row >= 1" }] };
  assert.throws(() => validatePolicy(raw), /unknown rule id retry\.bogus/);
});

// SignalTracker (R6) and CacheState (A7, A9) tests, including the S1 regression.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeFeatures, touchedPaths, toolEvents } from "../src/signals.ts";
import { cacheView } from "../src/pricing/cache-state.ts";
import { Convo, STRONG, CHEAP } from "./helpers.ts";

const keyOf = (p: string, id: string) => (p === STRONG.provider && id === STRONG.model ? "strong" : p === CHEAP.provider && id === CHEAP.model ? "cheap" : null);
const feats = (c: Convo, reason: any = "continuation") => computeFeatures(c.msgs, { reason, cwd: "/repo", keyOf });

test("failed commands in a row and failing test runs after edits", () => {
  const c = new Convo().user("fix the bug")
    .turn(STRONG, [{ name: "edit", args: { path: "src/a.py" } }])
    .turn(STRONG, [{ name: "bash", args: { command: "pytest -q" }, isError: true, out: "1 failed" }])
    .turn(STRONG, [{ name: "edit", args: { path: "src/a.py" } }])
    .turn(STRONG, [{ name: "bash", args: { command: "pytest -q" }, isError: true, out: "1 failed" }]);
  const f = feats(c);
  assert.equal(f.failing_test_runs_after_edit, 2);
  assert.equal(f.failed_commands_in_row, 2);
  assert.equal(f.same_region_edits_last_10, 2);
  assert.equal(f.progress_turns_in_row, 0);
});

test("a passing test run resets failing-after-edit; re-running without an edit does not count", () => {
  const c = new Convo().user("x")
    .turn(STRONG, [{ name: "edit", args: { path: "a.py" } }])
    .turn(STRONG, [{ name: "bash", args: { command: "pytest" }, isError: true }])
    .turn(STRONG, [{ name: "bash", args: { command: "pytest" }, isError: true }])
    .turn(STRONG, [{ name: "edit", args: { path: "a.py" } }])
    .turn(STRONG, [{ name: "bash", args: { command: "pytest" } }]);
  const f = feats(c);
  assert.equal(f.failing_test_runs_after_edit, 0);
  assert.equal(f.turns_without_progress, 0);
});

test("test runners that exit 0 but print failures count as failing", () => {
  const c = new Convo().user("x")
    .turn(STRONG, [{ name: "edit", args: { path: "a.py" } }])
    .turn(STRONG, [{ name: "bash", args: { command: "python -m pytest" }, out: "=== 3 failed, 10 passed ===" }]);
  assert.equal(toolEvents(c.msgs).at(-1)!.testFailed, true);
});

test("progress turns in a row, turns without progress, turns since switch", () => {
  const c = new Convo().user("x");
  for (let i = 0; i < 4; i++) c.turn(STRONG, [{ name: "read", args: { path: `f${i}.py` } }]);
  c.turn(CHEAP, [{ name: "read", args: { path: "g.py" } }]).turn(CHEAP, [{ name: "read", args: { path: "h.py" } }]);
  const f = feats(c);
  assert.equal(f.progress_turns_in_row, 6);
  assert.equal(f.turns_without_progress, 6);
  assert.equal(f.turns_since_switch, 2);
  assert.equal(f.current, "cheap");
  assert.equal(f.non_google_tool_calls_in_history, true);
});

test("touched paths come from tool calls, never from prompt text (constitution rule 3)", () => {
  const c = new Convo().user("please do not touch payments/ledger.py, just README")
    .turn(STRONG, [{ name: "read", args: { path: "/repo/README.md" } }, { name: "bash", args: { command: "cat ./auth/session.py | head" } }]);
  const paths = touchedPaths(toolEvents(c.msgs), "/repo");
  assert.deepEqual(paths, ["README.md", "auth/session.py"]);
  assert.ok(!paths.some((p) => p.includes("payments")));
});

test("S1 regression: a 10-call tool loop on continuation requests keeps the cache warm", () => {
  // The run starts 7+ minutes before the decision, but the agent made a request every few seconds.
  const c = new Convo().user("long task");
  c.turn(STRONG, [{ name: "read", args: { path: "a.py" } }], { prefix: 60_000 });
  for (let i = 0; i < 10; i++) c.wait(40).turn(STRONG, [{ name: "read", args: { path: `b${i}.py` } }], { prefix: 60_000, cacheRead: 59_900 });
  const now = c.t + 9_000; // 9 s after the previous request started
  const v = cacheView({ messages: c.msgs, provider: STRONG.provider, id: STRONG.model, ttl_s: 300, now_ms: now, last_compaction_ms: null });
  assert.equal(v.warm, true);
  assert.ok(v.idle_s! < 15, `idle_s ${v.idle_s}`);
  const first = (c.msgs.find((m) => m.role === "assistant") as any).timestamp;
  assert.ok(now - first > 400_000, "the first request of the run was more than 400 s ago");
});

test("idle gap beyond 90% of the lifetime makes the cache cold", () => {
  const c = new Convo().user("x").turn(STRONG, [], { prefix: 30_000 });
  const v = cacheView({ messages: c.msgs, provider: STRONG.provider, id: STRONG.model, ttl_s: 300, now_ms: c.t + 271_000, last_compaction_ms: null });
  assert.equal(v.warm, false);
});

test("R5/A9: compaction after the last request marks the cache cold", () => {
  const c = new Convo().user("x").turn(STRONG, [], { prefix: 30_000 });
  const now = c.t + 5_000;
  const v = cacheView({ messages: c.msgs, provider: STRONG.provider, id: STRONG.model, ttl_s: 300, now_ms: now, last_compaction_ms: now - 1000 });
  assert.equal(v.warm, false);
  assert.equal(v.compaction_since, true);
});

test("another model's thinking since our last request makes our prefix stale", () => {
  const c = new Convo().user("x").turn(STRONG, [], { prefix: 30_000 }).turn(CHEAP, [], { thinking: true });
  const v = cacheView({ messages: c.msgs, provider: STRONG.provider, id: STRONG.model, ttl_s: 300, now_ms: c.t, last_compaction_ms: null });
  assert.equal(v.stale_prefix, true);
  assert.equal(v.warm, false);
});

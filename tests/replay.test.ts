// R8: a replay tool re-runs a policy version over old traces.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { RulesEngine } from "../src/engines/rules.ts";
import { Router } from "../src/router.ts";
import { TraceWriter } from "../src/trace/writer.ts";
import { replayRecord } from "../scripts/replay.ts";
import { PACKAGE_ROOT } from "../src/config.ts";
import { Convo, STRONG, policy, prices, readJsonl, testConfig, tmpDir } from "./helpers.ts";

async function traceWithStepDown(): Promise<string> {
  const w = new TraceWriter(join(tmpDir(), "t.jsonl"));
  const r = new Router({ policy: policy(), prices: prices(), config: testConfig(), engine: new RulesEngine(), writer: w, sessionId: "s", contextWindows: { strong: 1e6, cheap: 1e6 }, ttl_s: { strong: 300, cheap: 300 } });
  const c = new Convo().user("x");
  for (let i = 0; i < 8; i++) {
    await r.route({ reason: i ? "continuation" : "user", messages: c.msgs, cwd: "/repo", now_ms: c.t });
    c.turn(STRONG, [{ name: "edit", args: { path: `f${i}.py` } }], { prefix: 20_000, cacheRead: i ? 19_000 : 0 });
    w.reconcile(c.msgs.findLast((m) => m.role === "assistant") as any);
  }
  await r.route({ reason: "continuation", messages: c.msgs, cwd: "/repo", now_ms: c.t });
  w.flushPending("end");
  return w.file;
}

test("replaying a trace under its own policy reproduces every decision", async () => {
  const file = await traceWithStepDown();
  const recs = readJsonl(file);
  assert.ok(recs.some((r) => r.policy_rule === "stepdown.progress"), "fixture contains a step-down");
  for (const rec of recs) {
    const r = replayRecord(rec, policy());
    if (!r) continue;
    assert.deepEqual(r.new, { model: r.old.model, rule: r.old.rule }, `decision ${rec.decision_id}`);
  }
});

test("replaying under a stricter policy shows what would change", async () => {
  const file = await traceWithStepDown();
  const strict = policy();
  strict.step_down = strict.step_down.map((r) => ({ ...r, when: "progress_turns_in_row >= 50 and turns_since_switch >= 6" }));
  const changed = readJsonl(file).map((rec) => replayRecord(rec, strict)).filter((r) => r && r.old.rule !== r.new.rule);
  // Every step-down in the old run (the fixture keeps answering on strong, so each later decision
  // is a step-down again) becomes "stay on strong" under the stricter rule.
  assert.ok(changed.length >= 1);
  for (const c of changed) { assert.equal(c!.old.rule, "stepdown.progress"); assert.equal(c!.new.model, "strong"); }
});

test("detect_failures.py runs over a trace and reports outcomes for S1..S5", async () => {
  const file = await traceWithStepDown();
  const out = JSON.parse(execFileSync("python3", [join(PACKAGE_ROOT, "scripts/detect_failures.py"), "--config", "", file], { encoding: "utf8" }));
  assert.deepEqual(Object.keys(out.outcome).sort(), ["S1", "S2", "S3", "S4", "S5"]);
  assert.equal(out.outcome.S1, 0);
});

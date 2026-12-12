// Key pools (CHANGELOG v0.2.2) and reference spend (tutors' $0 rule).
import { test } from "node:test";
import assert from "node:assert/strict";
import { KeyPool, isKeyDead, keyEnvNames, labelOf, startOffset } from "../src/keys/pool.ts";
import { buildReceipt } from "../src/ui/receipt.ts";
import { prices } from "./helpers.ts";

test("keyEnvNames: numbered keys in numeric order, gaps allowed, empty values skipped; plain name as fallback", () => {
  const env = { GEMINI_API_KEY_10: "j", GEMINI_API_KEY_2: "b", GEMINI_API_KEY_1: "a", GEMINI_API_KEY_3: "", GEMINI_API_KEY: "plain", OTHER_1: "x" };
  assert.deepEqual(keyEnvNames("GEMINI_API_KEY", env), ["GEMINI_API_KEY_1", "GEMINI_API_KEY_2", "GEMINI_API_KEY_10"]);
  assert.deepEqual(keyEnvNames("OPENROUTER_API_KEY", { OPENROUTER_API_KEY: "k" }), ["OPENROUTER_API_KEY"]);
  assert.deepEqual(keyEnvNames("OPENROUTER_API_KEY", {}), []);
});

test("KeyPool uses keys in turn from the start offset and spreads use evenly", () => {
  const p = new KeyPool("google", ["K_1", "K_2", "K_3"], 1);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(() => p.pick()!.env), ["K_2", "K_3", "K_1", "K_2", "K_3", "K_1"]);
  assert.deepEqual(p.state().used, { K_1: 2, K_2: 2, K_3: 2 });
});

test("a quota or auth refusal retires the key; overload (503) does not", () => {
  const p = new KeyPool("google", ["K_1", "K_2"], 0);
  assert.equal(p.reportFailure("K_1", "503 This model is currently experiencing high demand"), false);
  assert.equal(p.reportFailure("K_1", "429 You exceeded your current quota, please check your plan and billing details"), true);
  assert.deepEqual([1, 2, 3].map(() => p.pick()!.env), ["K_2", "K_2", "K_2"]);
  assert.equal(p.reportFailure("K_2", "400 API key not valid. Please pass a valid API key."), true);
  assert.equal(p.pick(), null, "every key retired");
});

test("labels carry the key number only, never the key", () => {
  assert.equal(labelOf("google", "GEMINI_API_KEY_7"), "google#7");
  assert.equal(labelOf("openrouter", "OPENROUTER_API_KEY"), "openrouter#1");
  assert.equal(startOffset("BEST-task__abc"), startOffset("BEST-task__abc"));
  assert.notEqual(startOffset("BEST-task__abc") % 25, startOffset("BEST-task__abd") % 25);
});

test("receipt: actual spend $0 next to reference spend at published prices", () => {
  const usage = (input: number, output: number) => ({ input, output, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, cost_total: 0, totalFromProvider: true, latency_ms: 1 });
  const rec = (model: string, u: ReturnType<typeof usage>) => ({ run_id: "r", task_id: "t", policy_version: "x", level: "L1", switched: false, floor_applied: false, to: { provider: "p", model, effort: "medium" }, usage: u }) as any;
  const r = buildReceipt([rec("gemini-3.8-flash", usage(1_000_000, 100_000)), rec("nvidia/nemotron-3.5-lightning:free", usage(1_000_000, 1_000_000))], prices(), false);
  assert.equal(r.actual_spend_usd, 0);
  // strong 0.75 + 0.1*3.75 = 1.125 ; cheap 0.05 + 0.16 = 0.21
  assert.equal(r.reference_spend_usd, 1.335);
  assert.equal(r.tokens_in, 2_000_000);
});

test("price gap between the pair is at least 3x on input and on output (tutors' rule)", () => {
  const p = prices();
  const s = p.models.strong!.reference!, c = p.models.cheap!.reference!;
  assert.ok(s.input_usd_per_mtok / c.input_usd_per_mtok >= 3, "input gap");
  assert.ok(s.output_usd_per_mtok / c.output_usd_per_mtok >= 3, "output gap");
});

test("T-16: isKeyDead tells key-level refusals from model overload; live counts unretired keys", () => {
  assert.equal(isKeyDead("429 You exceeded your current quota, please check your plan and billing details"), true);
  assert.equal(isKeyDead("API key not valid. Please pass a valid API key."), true);
  assert.equal(isKeyDead("503 This model is currently experiencing high demand"), false);
  assert.equal(isKeyDead(null), false);
  const p = new KeyPool("google", ["K_1", "K_2"], 0);
  assert.equal(p.live, 2);
  p.reportFailure("K_1", "quota exceeded");
  assert.equal(p.live, 1);
});

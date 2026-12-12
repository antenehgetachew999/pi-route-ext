import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate, test as holds } from "../src/policy/expr.ts";
import { validatePolicy } from "../src/config.ts";
import { policy } from "./helpers.ts";

test("comparisons, and/or/not, arithmetic and dotted names", () => {
  const v = { a: 5, b: 6, warm: true, candidate: { provider: "google", contextWindow: 100 }, ctx: 95 };
  assert.equal(holds("a >= 5 and b >= 6", v), true);
  assert.equal(holds("a >= 6 or not warm", v), false);
  assert.equal(holds("candidate.contextWindow < ctx * 1.1", v), true);
  assert.equal(holds("candidate.provider == google", v, new Set(["google"])), true);
  assert.equal(evaluate("(a + 1) * 2", v), 12);
});

test("unknown names fail loudly instead of passing silently", () => {
  assert.throws(() => evaluate("turns_since_swich < 3", { turns_since_switch: 1 }), /unknown name/);
  assert.throws(() => evaluate("candidate.provider == googel", { candidate: { provider: "x" } }, new Set(["google"])), /unknown name/);
});

test("policy.yaml loads and every rule expression validates", () => {
  const p = policy();
  assert.equal(p.version.length > 0, true);
  assert.ok(p.no_switch.some((r) => r.id === "noswitch.incompatible_history"));
});

test("a typo in a policy rule is rejected at load", () => {
  assert.throws(() => validatePolicy({
    version: "x", models: { strong: { provider: "google", id: "g", tier: 3 } }, pinned_default: "strong",
    no_switch: [{ id: "noswitch.bad", when: "turns_since_swich < 3" }],
  }), /unknown name/);
});

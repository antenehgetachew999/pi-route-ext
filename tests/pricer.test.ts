// T-07 SwitchPricer acceptance (spec/05 worked example; must match scripts/switch_math.py).
import { test } from "node:test";
import assert from "node:assert/strict";
import { price, callCost, type TokenPrice } from "../src/pricing/pricer.ts";
import type { CacheView } from "../src/types.ts";

const A: TokenPrice = { p: 1, q: 0, r: 0.05, w: 1.25 };
const B: TokenPrice = { p: 0.2, q: 0, r: 0.05, w: 1.25 };
const warm: CacheView = { warm: true, idle_s: 9, ttl_s: 300, last_request_start: null, covered: 60_000, compaction_since: false, stale_prefix: false };
const cold: CacheView = { ...warm, warm: false, covered: 0 };
const base = { prefix: 60_000, fresh: 0, out: 0, stay: A, cand: B, horizon_calls: 6, margin_pct: 10, unit_usd: 1 };

test("T-07a warm A, cold B, B at 1/5 price: stay 3,000, switch 15,000, breakeven 5.0", () => {
  const e = price({ ...base, cacheStay: warm, cacheCand: cold });
  assert.equal(Math.round(e.stay_cost_usd), 3000);
  assert.equal(Math.round(e.switch_cost_usd), 15000);
  assert.equal(e.breakeven_calls, 5);
  assert.equal(e.stay_token_eq, 3000);
  assert.equal(e.switch_token_eq, 15000);
});

test("T-07b cold A: staying costs a full rewrite (75,000), the S1 false belief", () => {
  const e = price({ ...base, cacheStay: cold, cacheCand: cold });
  assert.equal(Math.round(e.stay_cost_usd), 75000);
  assert.equal(Math.round(callCost(A, 60_000, 0, 0, 0)), 75000);
});

test("T-07c steady-state difference <= 0: breakeven is null and never met", () => {
  const e = price({ ...base, stay: B, cand: A, cacheStay: warm, cacheCand: cold });
  assert.equal(e.breakeven_calls, null);
  assert.equal(e.breakeven_met, false);
});

test("breakeven 5 within horizon 6 is met only if the horizon saving beats the margin", () => {
  const e = price({ ...base, cacheStay: warm, cacheCand: cold });
  // horizon 6: stay 3000*6 = 18000; switch 15000 + 5*600 = 18000 -> no saving, not met.
  assert.equal(e.breakeven_met, false);
  const longer = price({ ...base, horizon_calls: 12, cacheStay: warm, cacheCand: cold });
  assert.equal(longer.breakeven_met, true);
});

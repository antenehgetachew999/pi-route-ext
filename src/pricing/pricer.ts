// SwitchPricer: next-call cost of staying vs switching, and amortised break-even (spec/05, R3, T-07).
// Must match scripts/switch_math.py. Does not read policy.yaml: horizon and margin are passed in.
import type { CacheView, Estimate, PriceRecord } from "../types.ts";

/** Per-token prices for one model in USD. */
export interface TokenPrice { p: number; q: number; r: number; w: number }

export function tokenPrice(rec: PriceRecord): TokenPrice {
  return {
    p: rec.base_input_usd_per_mtok / 1e6,
    q: rec.output_usd_per_mtok / 1e6,
    r: rec.cache_read_multiplier,
    w: rec.cache_write_multiplier,
  };
}

/** Cost of one request with `covered` prefix tokens readable from cache. */
export function callCost(m: TokenPrice, prefix: number, fresh: number, covered: number, out: number): number {
  const c = Math.min(covered, prefix);
  return c * m.r * m.p + (prefix + fresh - c) * m.w * m.p + out * m.q;
}

/** Per-call cost once the new model's cache is warm. */
export function steadyState(m: TokenPrice, prefix: number, out: number): number {
  return prefix * m.r * m.p + out * m.q;
}

export interface PriceArgs {
  prefix: number;
  fresh: number;
  out: number;
  stay: TokenPrice;
  cand: TokenPrice;
  cacheStay: CacheView | null;
  cacheCand: CacheView | null;
  horizon_calls: number;
  margin_pct: number;
  /** Price of one token-equivalent: the strong model's base input price per token. */
  unit_usd: number;
}

export function price(a: PriceArgs): Estimate {
  // spec/05: covered_A = P when the current model is warm, else 0.
  const coveredStay = a.cacheStay?.warm ? a.prefix : 0;
  const coveredCand = a.cacheCand?.warm ? Math.min(a.cacheCand.covered, a.prefix) : 0;
  const stay = callCost(a.stay, a.prefix, a.fresh, coveredStay, a.out);
  const sw = callCost(a.cand, a.prefix, a.fresh, coveredCand, a.out);
  const d = steadyState(a.stay, a.prefix, a.out) - steadyState(a.cand, a.prefix, a.out);
  const breakeven = d <= 0 ? null : Math.max(0, (sw - stay) / d);
  // Saving over the horizon: first call difference plus (k-1) steady-state calls.
  const k = a.horizon_calls;
  const stayTotal = stay + (k - 1) * steadyState(a.stay, a.prefix, a.out);
  const switchTotal = sw + (k - 1) * steadyState(a.cand, a.prefix, a.out);
  const saving = stayTotal - switchTotal;
  const met = breakeven !== null && breakeven <= k && saving > (a.margin_pct / 100) * stayTotal;
  const eq = (usd: number) => (a.unit_usd > 0 ? Math.round(usd / a.unit_usd) : 0);
  return {
    prefix_tokens: a.prefix,
    new_tokens: a.fresh,
    output_tokens: a.out,
    stay_cost_usd: round6(stay),
    switch_cost_usd: round6(sw),
    stay_token_eq: eq(stay),
    switch_token_eq: eq(sw),
    breakeven_calls: breakeven === null ? null : Math.round(breakeven * 100) / 100,
    horizon_calls: k,
    breakeven_met: met,
  };
}

function round6(x: number): number { return Math.round(x * 1e6) / 1e6; }

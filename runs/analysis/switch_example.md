# Worked switch decision: copier, decision 28

This worked example backs DESIGN.md, "Switch-cost model". Every input comes from `traces/BEST-copier-org__copier-2646__ogb25Wt.jsonl`, where line 26 is decision 24, line 30 is decision 28 and line 31 is decision 29. Prices come from `policy/prices.json`, and the formula is `callCost()` in `src/pricing/pricer.ts`.

| Step | Input from the record | Result |
|---|---|---|
| Cache state | Hydrogen idle 31.6 s < 270 s (0.9 × 300), no compaction; Nemotron never sent this prefix | stay warm (covered = 72,012); switch cold (covered = 0) |
| Stay, Hydrogen | 72,012 × 0.05 × $1.50/M + 513 × 1.0 × $1.50/M + 979 × $7.50/M | $0.005401 + $0.000770 + $0.007343 = **$0.013513** (`est.stay_cost_usd`) |
| Switch, Nemotron | All prices $0; (72,012 + 513) × 1.0 × $0 | **$0** (`est.switch_cost_usd`) |
| Break-even | steady stay = 72,012 × $0.075/M + 979 × $7.50/M = $0.012743; k* = (0 − 0.013513) / 0.012743 < 0 | **0 calls** (`breakeven_calls: 0`, `breakeven_met: true`) |
| Reported, decision 24 (Hydrogen, before) | `usage`: input 2,941, cacheRead 69,071 | 96% of the prompt read from cache |
| Reported, decision 28 (Nemotron) | `usage`: input 46,563, cacheRead 0, output 3,786, `cost_total` 0, 31,987 ms | Cold as estimated; $0 as estimated; output 3.9× the estimate (thinking) |
| Reported, decision 29 (Nemotron) | `usage`: cacheRead 48,576 | Nemotron's own cache is warm after one call |
| Going back, decision 29 | `est.switch_cost_usd` = (46,563 + 5,787) × $1.50/M + 1,096 × $7.50/M | **$0.086745**, against about $0.020 if Hydrogen were warm. The lost cache is worth about $0.066 |

**When a switch pays.** A switch pays when the cold first call is recovered within 6 calls by the cheaper steady-state price.
- Here it pays from call 1: Hydrogen's cached input ($0.075/M) costs more than Nemotron's uncached input, even at Nemotron's paid reference price ($0.05/M). All 144 estimates made on Hydrogen have `breakeven_calls: 0`.
- With a 2× price gap instead of 30× (a hypothetical $0.75/$3.75 model, cache read 0.1), the same request gives k* ≈ 12 calls. That is more than the 6-call horizon, so `noswitch.warm_cache` would block the switch until Hydrogen's cache went cold.

**Cache-write premium.** w multiplies the uncached part `(P + N − covered)·w·p`. On this switch covered = 0, so with w = 1.25 the switch's input would be 72,525 × 1.25 × p instead of 72,525 × p. Here w = 1.0 for both models, so it adds nothing. `src/config.ts:141` reads `cache_write_multiplier`, or `cache_write_multiplier_5m` if that is absent.

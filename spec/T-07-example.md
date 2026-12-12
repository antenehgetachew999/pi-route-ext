# T-07 SwitchPricer (example SDD task file; copy to tasks/ and write one per component)
Implements: spec/05, R3. Reference: scripts/switch_math.py (numbers must match).
Inputs: prefix tokens, new tokens, expected output tokens, per-model price record, per-model CacheState.
Outputs: `{stay_cost_usd, switch_cost_usd, stay_token_eq, switch_token_eq, breakeven_calls}`.
Acceptance: prefix 60,000, warm A, cold B, B at 1/5 price, r=0.05, w=1.25 -> stay 3,000, switch 15,000, breakeven 5.0. Cold A -> stay 75,000. If steady-state difference <= 0, breakeven is null.
Must not: read policy.yaml; touch the request payload.
Done when: tests T-07a..c pass; trace `est` fields filled; owner can state where the estimate stops holding.

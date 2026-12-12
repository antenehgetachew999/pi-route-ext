# 05 Switch-cost model

Everything is priced in USD from `policy/prices.json` and also in token-equivalents of the strong model's base input price, so it can be compared with the brief's worked example.

## Inputs
- P: tokens in the current prefix (last request input + cacheRead + cacheWrite)
- N: new tokens this request adds
- O: expected output tokens (rolling mean per model; default equal for both)
- For model M: base input price p_M, output price q_M, cache-read multiplier r_M, cache-write multiplier w_M (w=1 when provider has no write premium), cache lifetime L_M seconds
- t_M: seconds since M's last request START (generation time counts against the lifetime for Anthropic)
- covered_M: tokens of the current prefix that M cached at its last request (0 if compaction or system-prompt change since)

## Cache state
warm_M = (t_M < 0.9 * L_M) and no compaction since and covered_M > 0 and not stale_prefix.

## Next-call cost
```
stay(A)   = covered_A*r_A*p_A + (P+N-covered_A)*w_A*p_A + O*q_A          (covered_A = P if warm else 0)
switch(B) = covered_B*r_B*p_B + (P+N-covered_B)*w_B*p_B + O*q_B          (covered_B > 0 only if B was used within its lifetime on this prefix)
```

## Does a switch pay? (break-even)
Steady-state per-call cost after the first call: c_A = P*r_A*p_A + O*q_A, c_B = P*r_B*p_B + O*q_B.
d = c_A - c_B. If d <= 0 the switch never pays. Otherwise break-even calls k* = (switch(B) - stay(A)) / d.
Switch only if k* <= horizon_calls and saving over the horizon exceeds margin_pct, or if the cache is cold for A (compaction, idle gap beyond lifetime, sub-task start), where switch(B) - stay(A) is small or negative.

## Worked example (brief's illustrative rates; check current price sheets)
P=60,000; r_A=0.05; w_B=1.25; B is one fifth of A's price; ignore N and O.
stay = 60,000*0.05 = 3,000; switch = 60,000*1.25/5 = 15,000; the switch is 5x dearer on this call.
Steady state: c_A = 3,000; c_B = 60,000*0.05/5 = 600; d = 2,400; k* = (15,000-3,000)/2,400 = 5 calls.
Reference code: `scripts/switch_math.py` (tests assert these numbers).

## What the estimate ignores (disclose in KNOWN_GAPS)
Prefix growth between calls; output-length differences between models (cheaper models may take more turns); thinking tokens; latency; cost of a lower pass rate.

## Drift check
After each call compare est vs reported cacheRead/cacheWrite. Log both. `scripts/drift_report.py` summarises mean absolute error per provider.

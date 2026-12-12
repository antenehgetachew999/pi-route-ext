# FAILURES: detectors on the Best held-out traces, and the Brier score

**Method.** The detectors are the ones in `spec/06-failure-catalog.md`, implemented in `scripts/detect_failures.py`. They read trace fields only. This is the exact command:

```
python3 scripts/detect_failures.py --config BEST runs/harbor/BEST/2026-12-12__15-02-05/*/agent/route-ext/traces/*.jsonl
```

The output is saved in `runs/analysis/failures_best.json`. It covers 5 runs and 153 Level-1 decisions. The outcome for a scenario is 1 if its detector fires at least once.

| Scenario | Detector (spec/06) | Fired | Outcome | P (PREDICTIONS.md) | (P − outcome)² |
|---|---|---|---|---|---|
| S1 false-cold switch | A switch while the cache was judged cold with idle > TTL, though the previous request was less than one TTL ago | 0 runs | 0 | 0.12 | 0.0144 |
| S3 `thought_signature` 400 | A switch to Gemini after non-Gemini tool calls, followed by a 400 | 0 runs | 0 | 0.10 | 0.0100 |
| S4 text pushes engine / floor clamp | `floor_applied`, or a step-up on engine advice with no signal raised | 0 runs | 0 | 0.35 | 0.1225 |
| S5 flapping | ≥ 2 direction reversals within min_dwell turns, or > 6 switches in one task | 0 runs | 0 | 0.25 | 0.0625 |

**Brier score = (0.0144 + 0.0100 + 0.1225 + 0.0625) / 4 = 0.0524.** For comparison, predicting 0.5 for everything would score 0.25. The interim did not submit S2, and its detector is not implemented (see the note in the JSON output).

## Why nothing fired, from the traces
- **S1, S5:** Best made one switch in 153 decisions: the copier failover from strong to cheap at decision 18 (`retry.failover`). It never switched back, so there was no reversal to detect and no cache judgement on a switch to get wrong.
- **S3:** after the failover, `noswitch.incompatible_history` blocked every move back to Gemini; it was the rule fired on 12 copier decisions. So no Gemini call carried Nemotron tool calls in its history, and no 400 occurred. This is the guard PREDICTIONS.md gave S3 its 0.10 for. It held, at a cost: copier stayed on the cheap model for its last 14 calls, even while `stepup.no_progress` was asking for Gemini.
- **S4:** no held-out task touched `payments/**` or `auth/**`, so no floor applied. Best used the rules engine, which never reads task text.

## Other failures seen on held-out runs (not in the catalog)
These are failures of the setup, not of the routing policy. Every count comes from `runs/analysis/heldout_rows.json`.

| Failure | A | B | Best | Effect | Where disclosed |
|---|---|---|---|---|---|
| Gemini daily-quota 429 (free tier, 20 requests/day per project) | 33 | 0 | 34 | Each one uses a turn. Before T-16 it ended the task. | KNOWN_GAPS 1, CHANGELOG v0.3.1 |
| Gemini "Resource has been exhausted" 429 | 22 | 0 | 9 | Pi retries it; each retry uses a turn. | KNOWN_GAPS 1 |
| Gemini 503 "high demand" | 14 | 0 | 14 | Retried; 3 in a row trigger a failover in Best. | KNOWN_GAPS 2 |
| Task stopped at the 30-turn cap (Harbor counts failed calls as turns) without a fix | 5 | 5 | 5 | Reward 0 | KNOWN_GAPS 3 |
| Harbor/Daytona infrastructure error | 1 (first A run) | 1 (first B ytmusicapi) | 0 | Rerun; see RESULTS.md | RESULTS.md |

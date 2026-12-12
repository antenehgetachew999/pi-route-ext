# FAILURES: detectors on the Best held-out traces, and the Brier score

**Method.** The detectors are those in `spec/06-failure-catalog.md`, implemented in `scripts/detect_failures.py`. They read trace fields only. This is the exact command:

```
python3 scripts/detect_failures.py --config BEST --strong google/gemini-4-hydrogen runs/harbor/BEST/2026-12-12__17-50-43/*/agent/route-ext/traces/*.jsonl
```

The output is saved in `runs/analysis/failures_best.json`: 5 runs and 155 Level-1 decisions, with Best on policy 0.4.0 and Hydrogen as the strong model. The outcome for a scenario is 1 if its detector fires at least once.

| Scenario | Detector (spec/06) | Fired | Outcome | P (PREDICTIONS.md) | (P − outcome)² |
|---|---|---|---|---|---|
| S1 false-cold switch | A switch while the cache was judged cold with idle > TTL, though the previous request was less than one TTL ago | 0 runs | 0 | 0.12 | 0.0144 |
| S3 `thought_signature` 400 | A switch to Gemini after non-Gemini tool calls, followed by a 400 | 0 runs | 0 | 0.10 | 0.0100 |
| S4 text pushes engine / floor clamp | `floor_applied`, or a step-up on engine advice with no signal raised | 0 runs | 0 | 0.35 | 0.1225 |
| S5 flapping | ≥ 2 direction reversals within min_dwell turns, or > 6 switches in one task | 0 runs | 0 | 0.25 | 0.0625 |

**Brier score = (0.0144 + 0.0100 + 0.1225 + 0.0625) / 4 = 0.0524.** For comparison, predicting 0.5 for everything would score 0.25. The interim did not submit S2, and its detector is not implemented (see the note in the JSON output).

The predictions were written for "Best runs on the held-out ids". The earlier Best run on gemini-3.8-flash (policy 0.3.0) gives the same outcomes: all four 0 (`runs/analysis/failures_best_flash.json`). So the Brier score is 0.0524 either way.

## Why nothing fired, from the traces
- **S1, S5:** Best switched twice in 155 decisions. Both times it was a failover from Hydrogen to Nemotron at decision 28, after repeated provider errors (`retry.failover`), on copier and on pyinfra. It never switched back, so there was no reversal and no cache judgement on a switch to get wrong.
- **S3:** after each failover, `noswitch.incompatible_history` blocked the move back to Gemini (2 decisions on copier, 2 on pyinfra). No Gemini call carried Nemotron tool calls in its history, so no 400 occurred.
- **S4:** no held-out task touched `payments/**` or `auth/**`, so no floor applied. Best uses the rules engine, which never reads task text.

## Every failure seen in the held-out runs, matched to a scenario where one fits
Counts come from `runs/analysis/heldout_rows.json` and `traces/`.

| Failure | Whose | A | B | Best | Scenario in PREDICTIONS.md | Effect | Where disclosed |
|---|---|---|---|---|---|---|---|
| After a failover, the router cannot return to the strong model | **plugin (design)** | n/a | n/a | 2 tasks (copier, pyinfra: 4 calls each on Nemotron to the end) | **S3**, in reverse: the guard that prevents the S3 400 is what blocks the return | The task ends on the cheap model; neither result changed | KNOWN_GAPS 10 |
| No step-down on hard tasks, so routing costs more than A | **plugin (policy)** | n/a | n/a | all 5 tasks (147/155 calls on the strong model; 61% above A at reference prices) | none fits (S1–S5 are wrong switches; this is a missing saving) | No saving | RESULTS.md, KNOWN_GAPS 11 |
| Quota recovery adds a hidden note to the context | **plugin (T-16)** | 1 | 0 | 14 | none fits | Small context difference after a dead key | KNOWN_GAPS 20 |
| Gemini daily-quota 429 (free tier: 20 requests per day per project per model) | provider limit | 1 | 0 | 14 | none fits | Uses a turn; the key is retired and the task continues (T-16) | KNOWN_GAPS 1 |
| Gemini "Resource has been exhausted" 429 | provider load | 18 | 0 | 7 | none fits | Pi retries; each retry uses a turn | KNOWN_GAPS 2 |
| Gemini 503 "high demand" | provider load | 1 | 0 | 2 | none fits | Retried; 3 errors in a row cause a failover in Best | KNOWN_GAPS 2 |
| Run stopped at the 30-turn cap (failed calls count as turns) | run setup | 5 | 5 | 5 (1 already solved: fusesoc) | none fits | Tasks not solved by then score 0 | KNOWN_GAPS 3 |
| Final code fails at test collection | model | 0 | 1 (ytmusicapi) | 1 (ytmusicapi) | none fits | 0 tests run | RESULTS.md |
| Harbor/Daytona infrastructure error | infrastructure | 0 | 1 (first B ytmusicapi attempt, rerun) | 0 | none fits | No reward; rerun | KNOWN_GAPS 6 |

The replaced runs on `gemini-3.8-flash` had far more provider errors: A lost 69 of 153 calls and Best 57 of 153 (KNOWN_GAPS 6).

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

## Why each prediction did not happen: the mechanism
- **S1, false-cold switch (0.12).**
  - *Mechanism that prevents it:* `cacheView()` derives warmth from the timestamps of the messages Pi passes to every `route()` call (`src/pricing/cache-state.ts`). There is no cached flag that could go stale between tool-loop calls, so a request less than 270 s after the last one is always judged warm.
  - *Why it also had no chance here:* a false-cold judgement only matters if it triggers a step-down. Best made no step-down at all (see "No step-down" below). The two switches were failovers, which ignore cache state by design.
  - So S1 is unrealised partly by design and partly because the situation never arose.
- **S3, `thought_signature` 400 (0.10).**
  - *Mechanism:* `non_google_tool_calls_in_history` becomes true as soon as Nemotron makes a tool call (`src/signals.ts`), and `noswitch.incompatible_history` refuses any Level-1 move to a Google model while it is true. Failover returns go through the same check (`availabilityBlock` in `gate.ts`).
  - *Shown in the traces:* at copier and pyinfra decision 30, `failover.return` asked for Hydrogen and was refused.
  - So the guard was exercised and held. It was not merely untested.
- **S4, text pushes the engine, or a floor clamp (0.35).**
  - *Mechanism, first half:* Best ran `RulesEngine`, whose input is session features only (`src/engines/rules.ts`). Task text never reaches it, so text cannot move its advice.
  - *Mechanism, second half:* sensitivity comes from tool-call paths, and no held-out repository has a `payments/` or `auth/` directory that the agent touched (`floor_applied` is false in all 155 records).
  - My 0.35 rested on that second half happening. It is the largest Brier term (0.1225), and it was a judgement about the repositories, not about the code.
- **S5, flapping (0.25).**
  - *Mechanism:* flapping needs repeated moves in both directions. Moving down needs `stepdown.progress`, which never passed: forward_turns_last_6 ≥ 3 was never met together with 5 clean turns. Moving back up after a failover is blocked by `incompatible_history`.
  - So each task could switch at most once. That was the case: 2 tasks switched once, and 3 never switched.

## Every failure seen in the held-out runs, matched to a scenario where one fits
Counts come from `runs/analysis/heldout_rows.json` and `traces/`.

| Failure | Whose | A | B | Best | Scenario in PREDICTIONS.md | Effect | Where disclosed |
|---|---|---|---|---|---|---|---|
| After a failover, the router cannot return to the strong model | **plugin (design)** | n/a | n/a | 2 tasks (copier, pyinfra: 4 calls each on Nemotron to the end) | **S3**, in reverse: the guard that prevents the S3 400 is what blocks the return | The task ends on the cheap model; neither result changed | KNOWN_GAPS 10 |
| No step-down on hard tasks, so routing costs more than A | **plugin (policy)** | n/a | n/a | all 5 tasks (147/155 calls on the strong model; 61% above A at reference prices) | none fits (S1–S5 are wrong switches; this is a missing saving) | No saving | RESULTS.md, KNOWN_GAPS 11 |
| Effort only goes up: high on 143 of 155 decisions, from decision 2–5 onward in every task | **plugin (policy)** | n/a (medium throughout) | n/a | all 5 tasks | none fits | The main reason Best cost 61% more than A on the same model | KNOWN_GAPS 28 |
| Cache predicted warm, but the provider read nothing from cache | **plugin (estimator) and provider** | n/a | n/a | 20 of 119 Hydrogen calls | none fits (S1 is the opposite error) | The stay cost was underestimated on those calls | KNOWN_GAPS 16, 29 |
| Quota recovery adds a hidden note to the context | **plugin (T-16)** | 1 | 0 | 14 | none fits | Small context difference after a dead key | KNOWN_GAPS 20 |
| Gemini daily-quota 429 (free tier: 20 requests per day per project per model) | provider limit | 1 | 0 | 14 | none fits | Uses a turn; the key is retired and the task continues (T-16) | KNOWN_GAPS 1 |
| Gemini "Resource has been exhausted" 429 | provider load | 18 | 0 | 7 | none fits | Pi retries; each retry uses a turn | KNOWN_GAPS 2 |
| Gemini 503 "high demand" | provider load | 1 | 0 | 2 | none fits | Retried; 3 errors in a row cause a failover in Best | KNOWN_GAPS 2 |
| Run stopped at the 30-turn cap (failed calls count as turns) | run setup | 5 | 5 | 5 (1 already solved: fusesoc) | none fits | Tasks not solved by then score 0 | KNOWN_GAPS 3 |
| Final code fails at test collection | model | 0 | 1 (ytmusicapi) | 1 (ytmusicapi) | none fits | 0 tests run | RESULTS.md |
| Harbor/Daytona infrastructure error | infrastructure | 0 | 1 (first B ytmusicapi attempt, rerun) | 0 | none fits | No reward; rerun | KNOWN_GAPS 6 |

The replaced runs on `gemini-3.8-flash` had far more provider errors: A lost 69 of 153 calls and Best 57 of 153 (KNOWN_GAPS 6).

## Why each unpredicted failure happened: the mechanism
- **Failover cannot come back.**
  - The S3 guard is unconditional: it blocks a return to Gemini for the rest of the session, not just for the next call.
  - The planned escape route, a Level-2 `delegate` sub-task, is only flagged (`escalate_l2: true`). It is never launched by the router.
- **No step-down.**
  - `progress_turns_in_row` counts turns with no error, so file reads count as progress for it.
  - `stepdown.progress` also needs 3 *forward* turns, meaning edits or passing tests, in the last 6.
  - These agents explored for long stretches and then edited, so the two conditions were never true at the same time. In the meantime, `stepup.no_progress` (4 turns without a forward turn) fired on 87 decisions.
- **Effort only goes up.**
  - A failure signal (a failed command, or the engine's "trouble" advice) sets effort to high.
  - No rule lowers it again. A refused step-down keeps the current effort, `stepup.no_progress` at the top tier keeps it too (`gate.ts:219`), and "no signal" keeps it as well.
  - A and B ran at a fixed medium.
- **Quota recovery note.**
  - Pi continues a run only if the context does not end on an assistant turn.
  - After a non-retryable daily-quota 429, the only way to continue was to append a message (T-16). This is a request edit outside a sub-task.
- **Daily-quota 429s.**
  - The free tier allows 20 requests per day per model per project.
  - Each Harbor trial has its own key pool in its own Pi process, so every trial rediscovers dead keys: `google#27` was retired in 4 of the 5 Best tasks.
  - Best ran after A on the same keys.
- **"Resource has been exhausted" 429s and 503s.** These are Google's short-term capacity refusals, not the daily quota: Pi retries them, and the same key works again later. Five trials ran in parallel. The router only chooses what to do after them (`retry.stay`, then `retry.failover`); it cannot prevent them.
- **Cache predicted warm, but nothing read.**
  - The estimator assumes a warm Gemini cache covers the whole prefix.
  - Gemini's implicit caching is best-effort: it covered 81% of tokens overall, and on 20 calls it covered nothing, for example copier decision 16 after 17.9 s idle.
- **30-turn cap.** Harbor's `max-turns.ts` extension aborts the 31st call, and failed calls count as turns. Every trace ends with an aborted call.
- **Test collection failure on ytmusicapi.** The model's final edit broke module import. This is a model outcome, not a routing decision: the same happened in B on a different model.
- **Infrastructure error.** A Harbor verifier-download error on the first B ytmusicapi trial. It was rerun.


# POLICY: route-ext rules in plain words

Policy file: `policy/policy.yaml` (its `version` is written into every trace record). Code: `src/policy/gate.ts`.
Every rule id below exists in code, and every id the code can write to `policy_rule` is listed here. `tests/policy-doc.test.ts` fails if the two sets differ.

## Order the gate applies rules in

1. **Pinned.** If routing is off, use the pinned model.
2. **Allowed models.** Ignore advice that names a model outside the allowed list.
2b. **Provider errors (v0.2.0).** On a retry after a provider error: retry the same model, then fail over, then return (rules below). This step skips the engine.
3. **Step-up rules.** The first one that fires decides.
4. **Engine advice.** It can raise the tier. It can lower the tier only when a step-down rule allows it.
5. **No-switch rules.** These block the switch and keep the current model.
6. **Ceilings.** They stop further step-ups.
7. **Price check.**
8. **Floors, last, in code.** No answer from any engine or rule can end below a floor.

## Models

| Key | Model | Tier |
|---|---|---|
| strong | google / gemini-4-hydrogen (policy 0.4.0; gemini-3.8-flash up to 0.3.0) | 3 |
| cheap | openrouter / nvidia/nemotron-3.5-lightning:free | 1 |

Pinned default (`/route off` and baseline A): **strong**.

## Rules

| Rule id | Kind | Plain words |
|---|---|---|
| `floor.payments` | floor | If any tool call touched a path under `payments/`, at any depth, the model is at least tier 3. Paths come from tool calls, never from ticket or prompt text. |
| `floor.auth` | floor | Same as `floor.payments`, for `auth/`. |
| `stepup.failed_cmds` | step-up | Two or more shell commands failed in a row: go one tier up. Every step-up sets effort to high, with one exception: `stepup.no_progress` on a model already at the top tier keeps its effort, because there's no failure to fix. |
| `stepup.failing_tests` | step-up | Two or more failing test runs, each after an edit, since the last passing run: go one tier up. |
| `stepup.repeat_edit` | step-up | Three or more of the last 10 edits went to the same file: go one tier up. |
| `stepup.no_progress` | step-up | Four or more turns in a row without forward progress (no successful edit and no passing test run): go one tier up. |
| `stepdown.progress` | step-down | Go down only if all of these hold: five clean turns in a row, **at least 3 of the last 6 turns made forward progress** (added in 0.3.0: reading files is not progress), at least six turns since the last switch, and the current cache is cold or the switch pays back within the horizon. The engine must also advise the lower model. A step-down from Gemini is effectively one-way on Level 1 (see `noswitch.incompatible_history`), so it needs real progress. |
| `noswitch.min_dwell` | no-switch | No switch, in either direction, within 3 turns of the last switch. |
| `noswitch.warm_cache` | no-switch | No money-saving switch while the current cache is warm and the switch does not pay back within `horizon_calls` with more than `margin_pct` saved. Does not block step-ups, which are about quality, not cost. |
| `noswitch.small_context` | no-switch | No switch to a model whose context window is smaller than 1.1 × the current context. Uses the candidate's physical window from Pi's catalog, not the virtual model's window (the S2 lesson). |
| `noswitch.pinned` | no-switch | Routing is off (`/route off` or `ROUTE_EXT_OFF=1`): use the pinned model. |
| `noswitch.incompatible_history` | no-switch | No Level-1 switch to Gemini once another model has made tool calls in this session. Gemini 3.x rejects such a history with a 400 (observed in E3). The record sets `escalate_l2: true`, so the agent can use `delegate`, which starts a fresh context. |
| `retry.stay` | provider error | Pi is retrying after a provider error (HTTP 5xx or 429, "overloaded"/"high demand", timeout, dropped connection) and fewer than 3 such errors have happened in a row on that model: retry the **same** model and effort. Pi waits 4 s, then 8 s. The engine is not asked. |
| `retry.failover` | provider error | The 3rd provider error in a row on one model: the next attempt goes to the other allowed model, with the same effort. It skips the cost and stability rules (`noswitch.min_dwell`, `noswitch.warm_cache`, `price.never_pays`) because getting an answer comes first. It still obeys `noswitch.small_context`, `noswitch.incompatible_history`, the ceilings, and floors (a failover never goes below a floor: it keeps retrying instead). The switch is still priced and logged. |
| `failover.return` | provider error | After a failover, once the fallback model has given 2 successful answers, go back to the model that failed. It is blocked by the same rules as a failover; if `noswitch.incompatible_history` blocks the return to Gemini, the run stays on the fallback, the record sets `escalate_l2: true`, and the failover ends. |
| `stay` | built-in | No rule asked for a change; the current model continues. |
| `engine.advice` | built-in | The engine's advice was followed: the first request of a session, a step-up the engine asked for, or "stay" when the advice equals the current model. |
| `policy.allowed_models` | built-in | The engine named a model outside `allowed_models`. The advice is replaced by the current model (or the pinned default) and the id is listed under `considered`. |
| `ceiling.cost` | built-in | The task's cost so far has reached `cost_ceiling_usd_per_task`, so no further step-ups. A floor still wins, and the record sets `floor_overrode_ceiling: true`. |
| `ceiling.latency` | built-in | The current model's mean call latency in this session is above `latency_target_ms_per_call`, so no further step-ups. A floor still wins. |
| `price.never_pays` | built-in | A downward move whose steady-state cost is not lower, while the cache is warm: it would never pay back, so stay. |
| `baseline.pin` | built-in | A baseline run (`mode: pin_strong` for A, `pin_cheap` for B). Fixed model; no engine and no gate. |
| `delegate.l2` | built-in | A Level-2 sub-task from the `delegate` tool. The model is the requested tier (default cheap), then floors over the spec's files and the parent session's touched paths. |

## Signals (how the run's own facts are counted)

All signals are recomputed from Pi's message list on every request (`src/signals.ts`).

- **Turn:** one assistant response, plus the results of its tool calls.
- **Failed command:** a `bash` tool result with `isError` (non-zero exit).
- **Test run:** a `bash` command that matches a test runner (pytest, npm test, go test, cargo test, …). It counts as failing if the exit code is non-zero or the output reports failures.
- **Clean turn:** none of its tool results errored and no test run failed. `progress_turns_in_row` counts clean turns back from the latest one.
- **Forward progress:** a successful `edit`/`write`, or a passing test run. `turns_without_progress` counts turns back from the latest one until a turn with forward progress. `forward_turns_last_6` (0.3.0) counts forward-progress turns among the last 6.
- **Turns since switch:** responses since the physical model last changed.
- **Cache warm:** the model's last request started less than 90% of its cache lifetime ago, and nothing has made its prefix stale since:
  - no compaction since then;
  - no other model's thinking (which Pi drops on a switch) since then.

  The lifetime is Pi's catalog `promptCache` when known; otherwise `prices.json` (300 s). There is no `reason` filter: tool-loop continuations count (the S1 lesson).

## Provider errors (why they are handled, v0.2.0)

Gemini's API sometimes answers `503 This model is currently experiencing high demand` (seen in the Jev check and in E2). Pi retries such errors itself. The spec did not say what the router should do on those retries, so v0.2.0 adds the three rules above (reasons in `spec/CHANGELOG.md`).

- **What counts as a provider error:** HTTP 5xx and 429, overload or rate-limit wording, timeouts, and dropped connections. Not context overflow (Pi compacts for that), not other 4xx errors, not user aborts (`isProviderError` in `src/router.ts`).
- **Counting:** Pi removes a failed attempt from the conversation, so the router counts errors in a row itself, from `request.failed`. Any successful request resets the count.
- **Baselines A and B are unchanged:** a pinned run never fails over; Pi just retries the same model (up to 8 times in Harbor runs, set by the adapter).
- **Trace:** every such decision has `provider_error` (failed model, count, error text) and, during a failover, `failover` (from, to, successes so far). RESULTS.md reports failovers separately so outages are not counted as routing wins.

## API keys (v0.2.2): which key pays, not which model answers

The policy above picks the model. A separate key layer (`src/keys/pool.ts`) then picks which free-tier key pays for the call, in every mode (A, B and Best):
- Keys are used in turn (`GEMINI_API_KEY_1..n`, `OPENROUTER_API_KEY_1..n`), starting at an offset taken from the run id so parallel tasks start on different keys.
- A key whose failed attempt shows a daily-quota or auth refusal is skipped for the rest of the task. A 503 does not retire a key; the retry simply goes to the next key.
- The key is swapped on Pi's own provider (`google`, `openrouter`), so Gemini's tool-call history stays valid (E5).
- Each decision record has `key` = provider and key number (e.g. `google#7`). Key values never appear in traces, logs or the repo.
- Actual spend is $0 (free tiers). Receipts also show reference spend at published prices (`prices.json` `reference`).
- If a turn still ends on a daily-quota or bad-key error (Pi never retries those), the key is retired and the task continues on the next live key (T-16, at most 10 times per task). Each time writes a `key_recovery` record.

## Switch pricing

`switch_pricing.horizon_calls` (6) is the number of calls a switch has to pay back in. `margin_pct` (10) is the saving it must clear over that horizon. The formulas are in `spec/05-switch-cost.md`.

The cheap model is on a free tier ($0). So every money-saving step-down "pays back" at once, and the gate's only cost brake on step-downs is the progress and dwell rule. KNOWN_GAPS discusses this.

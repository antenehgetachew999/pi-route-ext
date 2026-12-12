# CLAIMS

Each claim states its confidence and the file behind it. A claim with no file is not made. Negative results come first (P1). The results are those in RESULTS.md: A and Best on `gemini-4-hydrogen` (policy 0.4.0), and B on Nemotron, on the 5 ids in HELDOUT.md.

**Confidence levels:**
- **High:** the files show it directly, and it does not depend on how many tasks we ran.
- **Medium:** the files show it, but only on these 5 tasks, run once each.
- **Low:** consistent with the files, but other explanations remain.

## What the held-out data does NOT support

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| N1 | **Routing did not save money on these tasks.** Best cost $2.40 at reference prices, against A's $1.49 on the same strong model (61% more); actual spend was $0 for both. Best stayed on the strong model for 147 of 155 calls. Its only cheap-model calls came from 2 failovers after errors, never from a planned step-down. | High for these 5 runs; says nothing about easier tasks | RESULTS.md, `runs/analysis/figures.json`, `traces/` |
| N2 | **Best's one pass (fusesoc) is not evidence for routing.** In that run Best used Hydrogen for all 31 calls, the same model as A, and had 29 successful calls to A's 23. | High that routing did not cause it; low on why A failed and Best passed (run-to-run variation is the likely reason) | `traces/BEST-olofk__fusesoc-776_interface__bnCdqfA.jsonl`, `runs/harbor/A/2026-12-12__17-26-16/olofk__fusesoc-776_interface__mKifdVE/` |
| N3 | **Best did worse than A on ytmusicapi.** Its final code fails at test collection (0 tests run); A's code ran the tests (5 passed). Best was also slower: median latency 2,908 ms against 2,484 ms, and median wall-clock 277 s against 222 s. | High | RESULTS.md, those trials' `verifier/` folders |
| N4 | **No pass-rate ranking of A, B and Best.** The scores are 0/5, 0/5 and 1/5 on 5 tasks with a 30-turn cap. Partial test counts are nearly identical across configs, so they mostly reflect tests that already passed. | High that the data cannot rank them | RESULTS.md, KNOWN_GAPS 3, 8, 9 |

## What the system does

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| C1 | **The policy is separate from the engines (R1).** Nothing under `src/engines/` imports `src/policy/` or reads `policy.yaml`. Changing engine means changing one config key. | High | `src/engines/types.ts`, the engine-swap test in `tests/`; `npm test`: 72/72 pass |
| C2 | **Floors are applied last, in code, and an engine's answer cannot go below them.** | High in tests; not exercised on held-out tasks (none touched `payments/` or `auth/`) | `src/policy/gate.ts` `clampToFloors()`, `tests/gate.test.ts`, `runs/analysis/failures_best.json` (S4 = 0) |
| C3 | **Every Best decision is one JSONL record and can be replayed.** Replaying all 155 held-out decisions under policy 0.4.0 changes 0 of them and keeps both switches. | High | `traces/`, `runs/analysis/replay_best.txt` |
| C4 | **The plugin loaded in every Harbor run.** Each counted trial's trace starts with `plugin_loaded`. | High | `traces/`, `runs/harbor/*/*/*/agent/route-ext/traces/` |
| C5 | **Every switch was estimated before it happened, and the provider's usage was logged after it.** The `est` field holds the stay and switch estimates; `usage` holds the input, cache read, cache write and output the provider reported, on all 132 successful Best calls. | High that both are logged. Medium on accuracy: on 119 Hydrogen calls, estimated input tokens are within 5% of reported, but estimated cost is 56% low ($1.05 against $2.37), from partial implicit caching and unmodelled thinking tokens (DESIGN, KNOWN_GAPS 16) | `traces/`, `runs/analysis/drift_best.json` |
| C6 | **Every decision is logged with its model, key and reason.** Each record has `from`, `to`, `policy_rule`, `key` (a label such as `google#7`, never a key value) and, after errors, `provider_error` and `failover`. | High | `traces/`; `git grep -E 'AIza[0-9A-Za-z_-]{30}\|sk-or-v1-[0-9a-f]{20}' HEAD` prints nothing |
| C7 | **Recommended pool: strong `google/gemini-4-hydrogen`, cheap `openrouter/nvidia/nemotron-3.5-lightning:free`.** | Medium (one day of runs) | see the table below |
| C8 | **Failover works.** After 3 provider errors in a row, Best moved to the other model and continued (copier and pyinfra, decision 28, `retry.failover`). | High (2 cases) | `traces/BEST-copier…`, `traces/BEST-pyinfra…` |
| C9 | **The guard against Gemini's `thought_signature` 400 held.** After each failover, `noswitch.incompatible_history` blocked the move back to Gemini (2 decisions per task), and no 400 occurred. | High (2 cases) | the same traces; `runs/analysis/failures_best.json` (S3 = 0) |
| C10 | **A dead key does not end a task.** In the Hydrogen runs, 15 daily-quota 429s (1 in A, 14 in Best) each retired the key and the task continued. Key rotation keeps Gemini's history valid. | High | `runs/analysis/heldout_rows.json`, `runs/experiments/E5/`, `runs/experiments/E6/`, `tasks/T-16.md` |
| C11 | **No catalog failure occurred; the predictions score Brier 0.0524.** | High that the detectors did not fire. Medium that the failures could not happen: S4's floor path never came up | FAILURES.md, `runs/analysis/failures_best.json` |
| C12 | **Actual spend was $0, and reference spend is reported next to it.** | High | receipts under `runs/harbor/`, RESULTS.md |

### C7: model recommendation evidence

| Check | Strong: `google/gemini-4-hydrogen` | Cheap: `openrouter/nvidia/nemotron-3.5-lightning:free` |
|---|---|---|
| Provider | Google AI Studio (Gemini API) | OpenRouter |
| Reference price per M tokens, input / cache read / output (checked 2026-12-12) | $1.50 / $0.075 / $7.50 (Pi 1.8.0 catalog; OpenRouter shows the same) | $0.05 / $0.005 / $0.16 (OpenRouter paid listing of the same model) |
| Price gap | 30× on input, 46.9× on output (the brief requires at least 3×) | |
| Largest request that succeeded | 75,168 tokens | 67,868 tokens |
| Tool calls | 251 of 257 successful calls in A and Best ended in a tool call | 150 of 155 successful B calls |
| Usage reported by the provider | every successful call | every successful call |
| Median latency per call | 2,484 ms (A) | 1,258 ms (B) |
| Limits seen | 20 requests per day per project per model (`quotaValue 20`), some "resource exhausted" 429s | 50 per day per account and 20 per minute (published); none hit |
| Actual spend | $0 | $0 |

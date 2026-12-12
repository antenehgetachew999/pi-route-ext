# CLAIMS

Each claim names the file that proves it. A claim with no file is not made. Negative results come first (P1).

## What the held-out data does NOT support
- **N1. Routing did not pay on these tasks.**
  - Best solved 0/5, the same as A and B.
  - Best's reference spend was $0.7812, higher than A's $0.7363 and 4.5× B's $0.1731.
  - Best did worse than A on cost and no better on reward.
  - Evidence: `RESULTS.md` totals, `runs/analysis/heldout_rows.json`.
- **N2. No pass-rate claim for any config.** All 15 held-out runs scored 0 under a 30-turn cap, and A and Best lost turns to provider errors (KNOWN_GAPS 1–3). Evidence: same files.
- **N3. B is not shown to be the better choice.** It was 5.4× faster (538 s vs 2,883 s of agent time) and 4.3× cheaper than A at reference prices. But it also solved nothing, and A was handicapped by quota errors. Evidence: `RESULTS.md` totals.

## What the system does, with evidence

| # | Claim | Evidence |
|---|---|---|
| C1 | **The policy is separate from the engines (R1).** Nothing under `src/engines/` imports `src/policy/` or reads `policy.yaml`. Changing engine means changing one config key (`config/route-ext.yaml` `engine:`). | `tests/` (engine-swap test), `src/engines/types.ts` header; `npm test`: 72/72 pass |
| C2 | **Floors are applied last, in code (R1b).** An engine answer of `cheap` on a `payments/` path comes out at the floor tier. No held-out task touched a floor path. | `tests/gate.test.ts`; `runs/analysis/failures_best.json` (S4 = 0) |
| C3 | **Every decision writes one trace record, and the trace can be replayed (R8).** Replaying all 153 Best held-out decisions under policy 0.3.0 changes 0 decisions and keeps 1 switch. | `runs/analysis/replay_best.txt`; traces in `runs/harbor/BEST/2026-12-12__15-02-05/*/agent/route-ext/traces/` |
| C4 | **The plugin loaded in every Harbor run (R9).** There is one `plugin_loaded` record per counted run (5 A, 5 + 1 B, 5 Best), and each names the policy version and the size of the key pools. | the trace files under `runs/harbor/` |
| C5 | **Provider-reported usage was logged after every successful call (R3, tutors' requirement).** All 366 successful calls (84 A, 155 B, 96 Best, plus 31 in the replaced B trial) carry input and output token counts. | `scripts/results_table.py`; traces |
| C6 | **Every switch is logged with its model, key and reason (tutors' requirement).** Each decision record has `from`, `to`, `policy_rule`, `key` (e.g. `google#7`; never a key value) and, for errors, `provider_error`. A scan of the git tree finds no key-shaped string. | traces; reproducible check: `git grep -E 'AIza[0-9A-Za-z_-]{30}\|sk-or-v1-[0-9a-f]{20}' HEAD` prints nothing |
| C7 | **Recommended models: A = `google/gemini-3.8-flash`, B = `openrouter/nvidia/nemotron-3.5-lightning:free`.** | see below |
| C8 | **Provider-error failover works (CHANGELOG v0.2.1).** After 3 provider errors in a row, Best moved to the other model once (copier, decision 18, `retry.failover`). Without retries it fell back instead of stalling; on tuning task scim2-models it did the same at decision 23. | `runs/harbor/BEST/2026-12-12__15-02-05/copier-org__copier-2646__qnWPNm3/`, `runs/tuning/BEST/2026-12-12__13-01-52/` |
| C9 | **The guard against the `thought_signature` 400 held (A1c, S3).** After the failover, `noswitch.incompatible_history` blocked all 12 attempts to go back to Gemini, and no 400 occurred. | copier trace; `runs/analysis/failures_best.json` (S3 = 0) |
| C10 | **Key rotation keeps Gemini history valid (E5), and a dead key no longer ends a task (T-16).** In held-out runs, 64 dead keys were retired and the task continued (31 in A, 33 in Best). Every A and Best task then reached the 30-turn cap instead of ending on a quota error, which the first A run did on all 4 tasks that ran. | `runs/experiments/E5/CONCLUSION.md`; `tasks/T-16.md` (live check); RESULTS.md |
| C11 | **No catalog failure happened, and the predictions scored Brier 0.0524.** Detectors S1, S3, S4 and S5 fired 0 times on Best held-out traces. | `FAILURES.md`, `runs/analysis/failures_best.json` |
| C12 | **Actual spend was $0, and reference spend is reported next to it (tutors' requirement).** Every receipt has `actual_spend_usd: 0` and `reference_spend_usd`. | `runs/harbor/*/*/*/agent/route-ext/runs/*.receipt.json` |

### C7: model recommendation evidence

| Check | A: `google/gemini-3.8-flash` | B: `openrouter/nvidia/nemotron-3.5-lightning:free` |
|---|---|---|
| Provider | Google AI Studio (Gemini API) | OpenRouter (NVIDIA model) |
| Reference price per M tokens, in / out (checked 2026-12-12) | $0.75 / $3.75 (Google list price) | $0.05 / $0.16 (OpenRouter paid listing of the same model) |
| Price gap | 15× on input, 23.4× on output (tutors require ≥ 3× on both) | |
| Largest request that succeeded | 33,583 tokens (input + cache) | 67,868 tokens |
| Tool calls work | 81 of 84 successful A calls ended in a tool call | 150 of 155 successful B calls ended in a tool call |
| Usage reported by the provider | 84/84 successful calls | 155/155 successful calls |
| Limits seen | 20 requests/day per project (daily-quota 429), frequent 503 "high demand", 45–145 s per call in tuning | 50/day per account and 20/min (published); no 429 in our runs |
| Actual spend | $0 (free tier) | $0 (`:free` route) |

Sources:
- prices: `policy/prices.json` (`reference`);
- requests and tool calls: traces under `runs/harbor/` (computed in the session that wrote this file with the same fields `scripts/results_table.py` reads);
- limits: 429 messages in the A and Best traces.

**Why this pair:**
- They come from two different providers with a gap well above 3×.
- Both handled real Pi requests with tool calls at $0.
- Gemini's quota and 503s are the main risk. The key pool, the failover rule and T-16 exist because of them.

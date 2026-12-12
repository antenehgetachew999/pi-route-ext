# CLAIMS

Each claim names the file that proves it. A claim with no file is not made. Negative results come first (P1). The main results use A and Best on `gemini-4-hydrogen` (policy 0.4.0) and B on Nemotron, as in RESULTS.md.

## What the held-out data does NOT support
- **N1. Routing did not pay on these tasks.**
  - Best's reference spend was $7.13, against $4.42 for A on the same strong model and $0.17 for B.
  - Best stayed on the strong model for 147 of 155 calls. Its only cheap-model calls came from failover after errors, not from a planned step-down.
  - Evidence: `RESULTS.md` totals, `runs/analysis/heldout_rows.json`.
- **N2. Best's one solved task is not evidence for routing.**
  - Best solved fusesoc (1/5); A and B solved none.
  - In that run Best used Hydrogen for all 31 calls, so it ran the same model as A. The difference comes from run-to-run variation: Best had 29 successful calls there, against A's 23.
  - One task in five is not a significant difference.
  - Evidence: `runs/harbor/BEST/2026-12-12__17-50-43/olofk__fusesoc-776_interface__bnCdqfA/`, `runs/harbor/A/2026-12-12__17-26-16/olofk__fusesoc-776_interface__mKifdVE/`.
- **N3. Best did worse than A on ytmusicapi.** Best's final code fails at test collection (0 tests run), while A's code ran the tests (5 passed). Evidence: RESULTS.md, the verifier folders of those trials.
- **N4. No pass-rate claim for any config.** These are 5 tasks under a 30-turn cap. Partial test counts are almost identical across A, B and Best (copier 6/7, pyinfra 10/13, fusesoc 14/15 for A and B), so they mostly reflect tests that already passed. Evidence: RESULTS.md.

## What the system does, with evidence

| # | Claim | Evidence |
|---|---|---|
| C1 | **The policy is separate from the engines (R1).** Nothing under `src/engines/` imports `src/policy/` or reads `policy.yaml`. Changing engine means changing one config key (`config/route-ext.yaml` `engine:`). | `tests/` (engine-swap test), `src/engines/types.ts` header; `npm test`: 72/72 pass |
| C2 | **Floors are applied last, in code (R1b).** An engine answer of `cheap` on a `payments/` path comes out at the floor tier. No held-out task touched a floor path. | `tests/gate.test.ts`; `runs/analysis/failures_best.json` (S4 = 0) |
| C3 | **Every decision writes one trace record, and the trace can be replayed (R8).** Replaying all 155 Best held-out decisions under policy 0.4.0 changes 0 decisions and keeps 2 switches; the Flash run replays the same way (153 decisions, 0 changed). | `runs/analysis/replay_best.txt`, `runs/analysis/replay_best_flash.txt` |
| C4 | **The plugin loaded in every Harbor run (R9).** Every counted run has a `plugin_loaded` record naming the policy version and key pool sizes. | the trace files under `runs/harbor/` |
| C5 | **Provider-reported usage was logged after every successful call (R3, tutors' requirement).** All 257 successful Hydrogen calls, all 8 Nemotron calls in Best and all 155 B calls carry input and output token counts. | traces; `scripts/results_table.py` |
| C6 | **Every switch is logged with its model, key and reason (tutors' requirement).** Each decision record has `from`, `to`, `policy_rule`, `key` (e.g. `google#7`; never a key value) and, for errors, `provider_error` and `failover`. | traces; reproducible check: `git grep -E 'AIza[0-9A-Za-z_-]{30}\|sk-or-v1-[0-9a-f]{20}' HEAD` prints nothing |
| C7 | **Recommended models: A = `google/gemini-4-hydrogen`, B = `openrouter/nvidia/nemotron-3.5-lightning:free`.** | see below |
| C8 | **Provider-error failover works.** After 3 provider errors in a row, Best moved to the other model (copier and pyinfra, decision 28, `retry.failover`). It continued instead of stalling. | `runs/harbor/BEST/2026-12-12__17-50-43/` (copier, pyinfra traces) |
| C9 | **The guard against the `thought_signature` 400 held (A1c, S3).** After each failover, `noswitch.incompatible_history` blocked the way back to Gemini, and no 400 occurred. | the same traces; `runs/analysis/failures_best.json` (S3 = 0) |
| C10 | **Key rotation keeps Gemini history valid, and a dead key does not end a task (E5, E6, T-16).** The Hydrogen runs recovered from 15 daily-quota 429s (1 in A, 14 in Best) and continued each time. | `runs/experiments/E5/`, `runs/experiments/E6/CONCLUSION.md`, `tasks/T-16.md`, RESULTS.md |
| C11 | **No catalog failure happened, and the predictions scored Brier 0.0524.** Detectors S1, S3, S4 and S5 fired 0 times on Best held-out traces, for the Hydrogen run and for the earlier Flash run. | `FAILURES.md`, `runs/analysis/failures_best.json`, `runs/analysis/failures_best_flash.json` |
| C12 | **Actual spend was $0, and reference spend is reported next to it (tutors' requirement).** Every receipt has `actual_spend_usd: 0` and `reference_spend_usd`. | `runs/harbor/*/*/*/agent/route-ext/runs/*.receipt.json` |

### C7: model recommendation evidence

| Check | A: `google/gemini-4-hydrogen` | B: `openrouter/nvidia/nemotron-3.5-lightning:free` |
|---|---|---|
| Provider | Google AI Studio (Gemini API) | OpenRouter (NVIDIA model) |
| Reference price per M tokens, in / out (checked 2026-12-12) | $1.50 / $7.50 (Pi 1.8.0 catalog; same on OpenRouter's listing) | $0.05 / $0.16 (OpenRouter paid listing of the same model) |
| Price gap | 30× on input, 46.9× on output (tutors require ≥ 3× on both) | |
| Largest request that succeeded | 75,168 tokens (input + cache) | 67,868 tokens (Flash-period B runs); 52,774 in Hydrogen Best |
| Tool calls work | 251 of 257 successful Hydrogen calls ended in a tool call | 150 of 155 successful B calls ended in a tool call |
| Usage reported by the provider | 257/257 | 155/155 |
| Limits seen | 20 requests per day per project per model (`quotaValue 20` in 15 daily-quota 429s); some "resource exhausted" 429s; 1–3 s typical call time | 50/day per account and 20/min (published); no 429 in our runs |
| Actual spend | $0 (free tier) | $0 (`:free` route) |

**Sources:**
- prices: `policy/prices.json` (`reference`);
- requests, tool calls and limits: traces under `runs/harbor/A/2026-12-12__17-*`, `runs/harbor/BEST/2026-12-12__17-50-43`, `runs/harbor/B/`;
- first check: `runs/experiments/E6/`.

**Why this pair:**
- They come from two providers, with a gap far above 3×.
- Both handled real Pi requests with tool calls at $0.
- Hydrogen's free quota is a separate allowance per model, so it was available on the same keys after Flash's had run out (CHANGELOG v0.4.0).

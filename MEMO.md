# MEMO

**To:** VP of Engineering, Copperline
**Date:** 2026-12-12
**Re:** Model routing in Pi (route-ext): results on the shared held-out tasks

## Recommendation
**Do not turn routing on by default.** Install route-ext with routing off, which pins Pi to the strong model. Engineers then get the per-task receipt and decision records at no extra cost. Turn routing on only after a larger test shows it saving money at an equal pass rate.

## What routing saved and cost on these tasks
We ran 5 SWE-rebench tasks that were not used for tuning, in three configurations (RESULTS.md):

| | Tasks passed | Cost at prices paid | Cost at published prices | Median latency per call |
|---|---|---|---|---|
| Strong model only (`gemini-4-hydrogen`) | 0/5 | $0 | $1.49 | 2.5 s |
| Cheap model only (Nemotron) | 0/5 | $0 | $0.04 | 1.3 s |
| Routing (Best) | 1/5 | $0 | $2.40 | 2.9 s |

- **Routing saved nothing; it cost 61% more than the strong model alone.** On these hard tasks the agent rarely made steady progress. The router is built to move to the cheap model only after a run of progress, so it stayed on the strong model for 147 of 155 calls.
- **Its one pass is not a routing win.** On that task the router never left the strong model, so it ran exactly as the strong-only setup did. The difference was run-to-run variation.
- **It also did worse on one task,** where its final code did not load in the tests.
- **Five tasks run once each cannot rank the three setups.** Partial test counts were almost identical across them.

## What an engineer will see
- **A receipt at the end of every task:** which models ran and how often, the cost, the cache hit rate, an estimate of the cost had the strong model been pinned, the actual spend, and the spend at published prices.
- **`/route` in Pi:** explains the latest decisions in plain words, for example "stayed on gemini-4-hydrogen: no progress for 3 turns (stepup.no_progress)".
- **One JSON record per decision** (`traces/`): the signals seen, the rule that fired, the cost of staying against switching, which key paid, and the usage the provider reported. A replay tool re-runs any policy version over these records.
- **Guarantees:** files under `payments/` and `auth/` are never handled by the cheap model; this is enforced in code after every other rule.

## How to turn it off
- In a session: type `/route off`. Pi is pinned to the strong model until `/route on`.
- For every session: set `ROUTE_EXT_MODE=pin_strong`, or uninstall with `pi remove <path to route-ext>`.

## What would change this recommendation
- **A larger test:** at least 20 tasks, run several times, with a higher turn limit and keys without daily limits.
- **The result to look for:** the router passing as many tasks as the strong model at clearly lower cost.
- **Two design fixes, needed before then:**
  - let the router step down on tasks that are going badly but are cheap to retry;
  - let it return to the strong model after a failover. Today it cannot, because Gemini rejects the cheap model's tool-call history.

# MEMO: should Copperline turn on model routing in Pi?

**To:** Copperline engineering lead
**Date:** 2026-12-12
**Re:** route-ext, week 1 held-out results

## Recommendation
**Do not turn routing on by default yet.** Keep route-ext installed with routing off (`/route off`, which pins the strong model). Turn it on only after a rerun on paid or higher-limit keys shows it saving money at no loss of pass rate.

## Why
- **It did not pay on held-out tasks.** On 5 SWE-rebench tasks that were not used for tuning:
  - pinned strong (A), pinned cheap (B) and the router (Best) each solved 0/5;
  - Best's reference cost was $0.78, against $0.74 for A and $0.17 for B;
  - Best stayed on the strong model for 139 of its 153 calls, because the no-progress signal kept asking for it.

  When nothing is being solved, routing has nothing to save (`RESULTS.md`).
- **The test is weak, and it was weak against A and Best.** Free-tier Gemini keys allow 20 requests a day per project. Quota errors and 503s took 69 of A's 153 calls and 57 of Best's, and each failed call used up one of the 30 turns. B, on OpenRouter, lost no calls. The results cannot tell whether routing would help a properly resourced strong model (`KNOWN_GAPS.md` 1–3).
- **The mechanics work and can be audited.**
  - Every decision, including "stay", is a JSON record with its rule, key label, cost estimate and the usage the provider reported.
  - A replay of Best's 153 held-out decisions reproduces all of them.
  - Floors for `payments/` and `auth/` are enforced in code.
  - None of the four failure detectors fired on held-out traces.
  - The one cross-provider failover was handled without the known Gemini history error (`CLAIMS.md`, `FAILURES.md`).

## What it costs to keep it installed with routing off
Nothing extra per request: in pinned mode there is no engine call and no gate. Engineers still get the per-task receipt and the trace, which show token use and the reference cost next to actual spend.

## What would change the recommendation
1. **Rerun A and Best without quota pressure** (paid keys, or one config per day), with a higher turn cap, on at least 20 held-out tasks.
2. **Look for a cost saving at equal pass rate.** If Best solves as many as A at clearly lower reference cost, turn it on for non-sensitive paths. Floors already keep `payments/` and `auth/` on the strong model.
3. **Fix the one-way step-down** before relying on the cheap model for long tasks: use the Level-2 sub-task, or a cheap model with compatible tool-call history (`KNOWN_GAPS.md` 8).

## Risks if turned on today
- After a failover to the cheap model, the router cannot move back to the strong one within that task.
- On free tiers, quota errors cost turns.
- A request that is too large (413) ends the task.

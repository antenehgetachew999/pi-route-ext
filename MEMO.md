# MEMO: should Copperline turn on model routing in Pi?

**To:** Copperline engineering lead
**Date:** 2026-12-12
**Re:** route-ext, week 1 held-out results

## Recommendation
**Do not turn routing on by default yet.** Keep route-ext installed with routing off (`/route off`, which pins the strong model). Turn it on only after a larger rerun shows it saving money at no loss of pass rate.

## Why
- **It did not pay on held-out tasks.** On 5 SWE-rebench tasks not used for tuning:
  - pinned strong (A, `gemini-4-hydrogen`) solved 0/5, pinned cheap (B, Nemotron) 0/5, and the router (Best) 1/5;
  - Best's reference cost was $7.13, against $4.42 for A and $0.17 for B;
  - Best stayed on the strong model for 147 of its 155 calls, because the no-progress signal kept asking for it. It never made a planned step-down.

  (`RESULTS.md`)
- **Best's one solve was not won by routing.** On that task (fusesoc) Best used the strong model for every call, exactly like A. Best simply had more successful calls in that run (29 against 23), and the model is not deterministic. Best also did worse than A on one task (ytmusicapi: its code failed to load in the tests). With 5 tasks and one run each, none of this is a significant difference (`CLAIMS.md` N1–N4).
- **The mechanics work and can be audited.**
  - Every decision, including "stay", is a JSON record with its rule, key label, cost estimate and the usage the provider reported.
  - A replay of Best's 155 held-out decisions reproduces all of them.
  - Floors for `payments/` and `auth/` are enforced in code.
  - None of the four failure detectors fired.
  - Two cross-provider failovers were handled without the known Gemini history error (`CLAIMS.md`, `FAILURES.md`).
- **How the test changed along the way.** The first runs used `gemini-3.8-flash` on free keys and lost about 40% of the strong model's calls to quota errors. We switched the strong model to Hydrogen, which has its own free quota, and left every routing rule unchanged. Failed calls fell to about 15%. Both sets of runs are reported (`RESULTS.md`, `KNOWN_GAPS.md` 1, 6).

## What it costs to keep it installed with routing off
Nothing extra per request: in pinned mode there is no engine call and no gate. Engineers still get the per-task receipt and the trace, which show token use and the reference cost next to actual spend.

## What would change the recommendation
1. **A larger rerun:** at least 20 held-out tasks, several runs per task, a higher turn cap, and keys without daily limits.
2. **A cost saving at equal pass rate:** if Best solves as many as A at clearly lower cost, turn it on for non-sensitive paths. Floors already keep `payments/` and `auth/` on the strong model.
3. **Two design fixes first:**
   - the router only steps down after a run of progress turns, so it never saves on tasks the agent finds hard (`KNOWN_GAPS.md` 11);
   - after a failover to the cheap model it cannot come back to the strong one (`KNOWN_GAPS.md` 10). The Level-2 sub-task, or a cheap model whose tool-call history Gemini accepts, would address this.

## Risks if turned on today
- It costs more than pinning the strong model, and brings no shown gain in pass rate.
- After a failover, the router stays on the cheap model for the rest of that task.
- A request that is too large (413) ends the task.

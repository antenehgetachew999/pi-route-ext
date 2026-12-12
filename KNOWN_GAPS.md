# KNOWN_GAPS

Every known gap, limit and confound, numbered so RESULTS.md, FAILURES.md and CLAIMS.md can point to them. Counts come from `runs/analysis/heldout_rows.json` (the Hydrogen A and Best runs, and B) unless another file is named. Flash-period counts come from `runs/analysis/heldout_rows_flash.json`.

## Evaluation confounds

1. **Free-tier errors still took some turns from A and Best, and none from B.**
   - Gemini's free tier allows 20 requests per day per project per model (`quotaValue 20`).
   - On Hydrogen, 20 of A's 153 calls and 23 of Best's 155 failed with 429 or 503; every B call succeeded. Harbor's 30-turn cap counts failed calls as turns.
   - Best ran after A on the same 30 keys, so it met 14 daily-quota 429s to A's 1; all were recovered (T-16).
   - The effect is much smaller than in the Flash runs, where A lost 69 of 153 calls and Best 57 of 153. We cannot see Google's quota counters, and some keys refused earlier than our own logs explain.
2. **Gemini overload errors are provider load, not our code.** They are retried and use turns and wall time:
   - Hydrogen A: 18 "resource exhausted" 429s and 1 503;
   - Hydrogen Best: 7 and 2.
3. **Small, capped runs.**
   - 5 held-out tasks, run once per config, capped at 30 model turns, 4 GB memory and 10 GB disk (Daytona limits; the tasks ask for 16 GB).
   - Every A and Best run ended at the cap (`aborted: true` in every receipt), including Best's solved fusesoc run.
   - One solve in 15 runs cannot rank the configs, and we make no pass-rate claim.
4. **Harbor's Pi `max_turns` extension adds one budget sentence to the system prompt.** It is the same in all configs and is not route-ext code.
5. **B ran with different settings from A and Best.**
   - B used policy 0.3.0, route-ext 0.3.0 (commit `7cd1f4f`) and default CPUs.
   - A and Best used policy 0.4.0, route-ext 0.3.1 (T-16) and 4 CPUs.
   - 0.3.0 and 0.4.0 differ only in the strong model, which B never calls.
   - T-16 only acts on a key-level refusal, and B had none.
   - CPU count changes sandbox speed, not what the model sees.
   - So B's behaviour should be the same either way, but that is an argument from the code, not a rerun.
6. **The strong model was changed after held-out results were seen** (CHANGELOG v0.4.0).
   - The first held-out A and Best runs used `gemini-3.8-flash`. Quota and overload errors took 69 and 57 of their 153 calls, while B lost none, so their effort was not comparable to B's.
   - Policy 0.4.0 changes only the strong model id and its prices; every rule and threshold is the same as 0.3.0.
   - It was frozen and tagged (`policy-v0.4.0-frozen`) before the Hydrogen held-out runs.
   - Before that, T-16 (quota recovery, plugin code, CHANGELOG v0.3.1) was also added after the first Flash A run.
   - Neither change touched routing logic. All three Flash configs scored 0/5, so there was no score to tune towards. Still, both changes followed held-out results. The brief asks for a policy "changed only when the evidence says the new version is better", and AGENTS.md rule 9 aims to rule out exactly this kind of change.
   - The replaced runs are kept in `runs/` and listed here. They are not in RESULTS.md, which reports only the runs it lists:

   | Replaced held-out run | Config | Passed | OK/calls | Why replaced | Folder |
   |---|---|---|---|---|---|
   | Flash A, first run (before T-16) | A | 0/4 + 1 Daytona error | 36/47 | Each task ended on its first daily-quota 429 | `runs/harbor/A/2026-12-12__13-22-27` |
   | Flash A, rerun | A | 0/5 | 84/153 | 69 calls lost to quota and overload errors | `runs/harbor/A/2026-12-12__15-01-45` |
   | Flash Best | Best | 0/5 | 96/153 | 57 calls lost | `runs/harbor/BEST/2026-12-12__15-02-05` |
   | B ytmusicapi, first attempt | B | no reward | 31/31 | Harbor `DownloadVerifierDirError`; rerun as `runs/harbor/B/2026-12-12__15-55-21` | `runs/harbor/B/2026-12-12__13-22-27/sigma67__…wHxwbAr` |

   The Flash analysis is in `runs/analysis/*_flash.*`. There, too, no failure detector fired and replay changed 0 decisions.
7. **Tuning evidence is thin.** We tuned on 3 non-held-out tasks (sql-metadata, wtforms, scim2-models), all reward 0 and all on Flash. The 0.3.0 step-down change rests on one observed bad step-down (wtforms) and on replay. The thresholds were never tested with Hydrogen on non-held-out tasks.
8. **Partial test counts are a weak signal.** copier 6/7, pyinfra 10/13 and fusesoc 14/15 come out the same for A and B, and mostly for Best too, so most passing tests passed before any change. The "tests passed" column in RESULTS.md should not be read as progress.
9. **Best's one solve is within run-to-run variation.**
   - On fusesoc, Best used Hydrogen for all 31 calls, the same as A.
   - Best had 29 successful calls to A's 23, and the model is not deterministic.
   - Each config ran once per task, so we cannot separate this from chance.

## Routing design limits

10. **Step-down is one-way, and failover cannot come back.**
    - After the cheap model has made tool calls, `noswitch.incompatible_history` blocks any move back to Gemini; without the block, Gemini returns a `thought_signature` 400 (E3).
    - On Hydrogen, Best failed over on copier and pyinfra at decision 28 and stayed on Nemotron for its last 4 calls in each.
    - In the Flash run, Best stayed on Nemotron for 14 calls on copier, while `stepup.no_progress` asked for Gemini.
    - The planned escape route, the Level-2 `delegate` sub-task, was never used (`l2_subtasks: 0` in every Best receipt).
11. **The router never stepped down on these tasks.** The step-down rule needs a run of progress turns. These tasks never produced one, so Best stayed on the strong model unless an error forced a failover, and it could not save money.
12. **Switch pricing has nothing to trade off when the cheap model is free.** Actual spend is $0 on both models, so the decision uses catalog and reference prices, not money actually spent.
13. **The receipts' reference spend is an upper bound.**
    - It charges cache reads at the full input price (`src/ui/receipt.ts`). With 65–89% cache reads on Hydrogen, that roughly doubles or triples the figure.
    - The receipt's `est_cost_pinned_strong_usd` uses catalog prices with cache discounts, so the two columns are not directly comparable.
    - RESULTS.md therefore does not use the receipts' `reference_spend_usd`. It recomputes cost from the provider-reported usage with cached input at the cache-read price (`scripts/results_figures.py`): A $1.49, B $0.04, Best $2.40. The receipts' upper bound is A $4.42, B $0.17, Best $7.13.
14. **The reference prices are stand-ins.**
    - Hydrogen: Pi 1.8.0 catalog and OpenRouter's listing ($1.50 / $7.50 per M); not checked on a Google pricing page.
    - Nemotron `:free` has no price; we use OpenRouter's paid listing of the same model ($0.05 / $0.16).
    - Both checked 2026-12-12.
15. **The switch-cost estimate leaves out** prefix growth between calls, output-length differences between models, thinking tokens, latency, and the cost of a lower pass rate (spec/05).
16. **The estimator underestimates Hydrogen's cost by 56%.** `scripts/drift_report.py` (written after the held-out runs, from the existing traces; no rerun) compares estimates with reported usage: $1.05 estimated against $2.37 reported over 119 calls. It assumes a warm cache covers the whole prefix, but Gemini's implicit cache covered 81%. It also does not model thinking tokens, which are billed as output. Input token counts are within 5%. The error biases the gate towards staying on the strong model. It was not corrected, because changing the pricer now would be tuning after the held-out runs.
17. **The Jev engine (R2) was not used on held-out tasks.** Best uses the rules engine. Jev was only checked in development.
18. **There is no S2 detector.** The interim did not submit S2, and `detect_failures.py` does not implement it.

## Provider and key handling limits

19. **413 (request too large) is not handled.** The tutors asked for "switch provider on 413". `isProviderError` treats a context overflow as non-retryable and Pi does not retry it, so a 413 ends the task. No call came close: the largest request was 75.2K tokens on Hydrogen and 67.9K on Nemotron, against windows of about 1M.
20. **Quota recovery (T-16) adds one hidden note to the conversation** each time it continues, so a run with key trouble sees slightly different context from a run without.
    - It works at most 10 times per task and stops when no key is left.
    - In the Hydrogen runs it fired once in A and 14 times in Best; in the Flash runs, 31 and 33 times.
    - The live check showed the model sometimes spends extra turns after the note.
21. **There is no shared ledger of key use across tasks.** Each task starts at a hashed key offset and learns which keys are dead on its own.
22. **OpenRouter free models allow 50 requests a day per account,** and keys on one account share that limit. B made 186 calls (155 counted, plus the replaced ytmusicapi trial), spread evenly over 7 keys (25–28 each).
23. **Pi's retry settings were raised** to 8 retries with a 4 s base and 60 s maximum delay (`harbor_adapter/route_ext_agent.py`). This is the same for A, B and Best.
24. **First request size.** Under Harbor the first Pi request was about 2K tokens, not the ~33K the tutors' note mentions; Harbor's Pi uses a shorter system prompt. Larger requests (up to 75.2K) succeeded later in the runs (CLAIMS.md C7).

## Process

25. **The repo was put under git after the interim, on 2026-12-12.**
    - The interim files (`interim/`, `PREDICTIONS.md`) are unchanged since the interim submission, but the first commit (`7cd1f4f`) cannot prove that by itself.
    - `HELDOUT.md` holds the held-out list exactly as received. It was committed after the held-out runs, in `d018c30`; it was not in the repo when they ran. The runs read `heldout_ids.txt`, the same five ids one per line, which has been in the repo since the first commit (`7cd1f4f`).
26. **The task outcome in `traces/` is attached after the run.** The plugin writes `outcome` as null, because the test result exists only after the agent stops. `scripts/attach_outcomes.py` fills `outcome` in the `traces/` copies from each trial's verifier files and records where it came from (`outcome.source`). The originals under `runs/` keep null.
27. **"Default effort" for A and B is Pi's medium thinking level** as set by route-ext pinned mode, not each provider's own default.

## More routing and estimator limits
28. **Effort only goes up.**
    - Best ran at high effort on 143 of its 155 decisions. In every task it reached high between decisions 2 and 5, and it never came back down.
    - A failure signal raises effort, and no rule lowers it: a refused step-down, `stepup.no_progress` at the top tier (`src/policy/gate.ts:219`) and "no signal" all keep the current effort.
    - A ran at medium throughout. This is the main reason Best cost 61% more than A on the same model (RESULTS.md, FAILURES.md).
29. **A cache predicted warm can still miss.**
    - On 20 of 119 Hydrogen calls, the router judged the cache warm, but the provider read 0 tokens from it. Example: copier decision 16, 17.9 s idle, 60,160 tokens uncached.
    - Gemini's implicit cache is best-effort. Over all calls it covered 81% of the tokens the router expected (`runs/analysis/drift_best.json`).
    - The estimator has no hit-rate factor, so these calls are priced as cached. They are part of the 56% underestimate in gap 16.

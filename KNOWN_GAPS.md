# KNOWN_GAPS

Every known gap, limit and confound, numbered so RESULTS.md, FAILURES.md and CLAIMS.md can point to them. Counts come from `runs/analysis/heldout_rows.json` unless another file is named.

## Evaluation confounds

1. **Free-tier quota took turns from A and Best but not from B.** Gemini's free tier allows 20 requests per day per project. 69 of A's 153 calls and 57 of Best's 153 failed with 429 or 503; every B call succeeded.
   - Harbor's 30-turn cap counts failed calls as turns, so A and Best had fewer real model turns than B. In the worst case, A on ytmusicapi had 6 successful calls out of 30.
   - The three configs therefore did not get equal effort, and the comparison is biased against A and Best.
   - A and Best ran at the same time and drew on the same 30 keys, which drained the quota faster.
   - Some keys refused after only 2–3 calls from our traces. Their projects had less quota left than our own logs account for, and we cannot see Google's counters.
2. **Gemini 503 "high demand" happened 14 times each in A and Best.** These are retried, and they use turns and wall time (A's agent time was 2,883 s against B's 538 s). They are provider load, not our code.
3. **Small, capped runs.** There were 5 held-out tasks, run once per config, capped at 30 model turns, 4 GB memory and 10 GB disk (Daytona limits; the tasks ask for 16 GB). All 15 runs scored 0, and every A and Best run ended at the cap (`aborted: true` in every receipt). We make no pass-rate claim, and the data cannot rank the configs on quality.
4. **Harbor's Pi `max_turns` extension adds one budget sentence to the system prompt.** It is the same in all configs and is not route-ext code.
5. **The runs used different plugin builds.**
   - The B runs that count used route-ext 0.3.0 (commit `7cd1f4f`). A and Best used route-ext 0.3.1 (tag `route-ext-v0.3.1`, the T-16 quota recovery).
   - All runs used policy 0.3.0.
   - B had no key errors, and T-16 only acts on a key-level refusal, so B's behaviour would be the same under either build. That is an argument from the code, not a rerun.
6. **One A run and one B trial were replaced** (RESULTS.md, last section). The first A run ended every task on the first daily-quota 429; it was rerun after the T-16 fix, which changed the plugin after the first held-out results were seen. The policy was not changed, and nothing was tuned on held-out data (CHANGELOG v0.3.1).
7. **Tuning evidence is thin.** We tuned on 3 non-held-out tasks (sql-metadata, wtforms, scim2-models), all reward 0. The 0.3.0 step-down change rests on one observed bad step-down (wtforms) and on replay.

## Routing design limits

8. **Step-down is one-way, and failover cannot come back.**
   - After the cheap model has made tool calls, `noswitch.incompatible_history` blocks any move back to Gemini; without the block Gemini returns a `thought_signature` 400 (E3).
   - On held-out copier, Best failed over at decision 18 and stayed on Nemotron for its last 14 calls, while `stepup.no_progress` asked for Gemini.
   - The planned escape route, the Level-2 `delegate` sub-task, was never used (`l2_subtasks: 0` in every Best receipt).
9. **Switch pricing has nothing to trade off when the cheap model is free.** Actual spend is $0 on both models, so the decision uses catalog and reference prices, not money actually spent.
10. **Reference spend is an upper bound.** It charges cache reads at the full input price (`src/ui/receipt.ts`). The receipt's `est_cost_pinned_strong_usd` uses catalog prices with cache discounts, so the two columns are not directly comparable.
11. **The cheap model's reference price is a stand-in.** `nemotron-3.5-lightning:free` has no price. We use OpenRouter's paid listing of the same model ($0.05 / $0.16 per M tokens), checked 2026-12-12.
12. **The switch-cost estimate leaves out** prefix growth between calls, output-length differences between models, thinking tokens, latency, and the cost of a lower pass rate (spec/05).
13. **There is no drift report.** spec/05 names `scripts/drift_report.py`, which would compare estimated and reported cache tokens per call; it was not written. Both numbers are in every decision record, but nobody has summarised them.
14. **The Jev engine (R2) was not used on held-out tasks.** Best uses the rules engine. Jev was only checked in development.
15. **There is no S2 detector.** The interim did not submit S2, and `detect_failures.py` does not implement it.

## Provider and key handling limits

16. **413 (request too large) is not handled.** The tutors asked for "switch provider on 413". `isProviderError` treats a context overflow as non-retryable and Pi does not retry it, so a 413 ends the task. No call in our runs came close: the largest request was 33.6K tokens on Gemini and 67.9K on Nemotron, against windows of about 1M.
17. **Quota recovery (T-16) adds one hidden note to the conversation** each time it continues, so a run with key trouble sees slightly different context from a run without. It works at most 10 times per task and stops when no key is left.
   - The live check showed the model sometimes spends extra turns after the note.
   - In held-out runs it fired 31 times in A and 33 in Best. It hit its limit of 10 once, on Best pyinfra.
18. **There is no shared ledger of key use across tasks.** Each task starts at a hashed key offset and learns which keys are dead on its own, so parallel tasks keep trying keys another task already found dead.
19. **OpenRouter free models allow 50 requests a day per account,** and keys on one account share that limit. B made 186 calls (155 in the runs counted in RESULTS.md, plus the replaced ytmusicapi trial), spread evenly over 7 keys (25–28 each).
20. **Pi's retry settings were raised** to 8 retries with a 4 s base and 60 s maximum delay (`harbor_adapter/route_ext_agent.py`). This is the same for A, B and Best.
21. **First request size.** Under Harbor the first Pi request was about 2K tokens (1,867–2,887 input), not the ~33K the tutors' note mentions; Harbor's Pi uses a shorter system prompt. Requests of 33.6K tokens did succeed later in the runs (CLAIMS.md C7).

## Process

22. **The repo was put under git after the interim, on 2026-12-12.** The interim files (`interim/`, `PREDICTIONS.md`) are unchanged since the interim submission, but the first commit (`7cd1f4f`) cannot prove that by itself. There is no `HELDOUT.md`; the held-out ids are in `heldout_ids.txt`.

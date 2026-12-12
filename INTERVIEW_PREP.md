# Interim interview prep (TRP2 Week 1)

Personal prep notes. Not part of the submission.

## What the interview asks (tenx rubric on the project)

| Dimension | Weight | Interview task | Evidence it is checked against |
|---|---|---|---|
| Realism | 35% | Trace one scenario from first symptom to root cause | `interim/world/`, public halves, `interim/SOURCES.md` |
| Sealed half | 25% | Defend the scenario's decoy | Root cause, milestones, unsafe moves, decoy, and baseline play |
| Predictions | 15% | Explain one probability | `PREDICTIONS.md` against the world and the plugin |
| Interview | 25% | — | Your answers checked against your files, so stay consistent with them |

The rule: **say what your files say.** If a file is weak, admit it and give the fix. Never claim more than a file shows.

---

## The one thing to get right: two layers per scenario

Each scenario exists twice. Expect to be asked why they differ.

1. **The real mechanism** in the plugin or provider, in `interim/scenarios/S*.md` and `PREDICTIONS.md`. Example: S1's `reason === "user"` filter in `CacheState`.
2. **The Sim Hours mechanism**, a catalogued simulator driver that produces the same symptoms so admission can test it. Example: S1 is `renamed-field-read-as-default`.

What to say if asked:
> "Sim Hours can only inject faults from its mechanism catalogue, and it models route-ext as a worker with releases (r1, r2) reading a request queue. In reality `route()` runs in-process inside each Pi session and there is no queue. `WORLD.md` has a section, 'Where this world simplifies reality', that says this. For each scenario I picked the catalogued driver whose evidence a responder would see the same way, and whose fix check flips when the real fix is applied (rollback to r1 for S3, S4, S5; the decoder update to layout v2 for S1)."

Every scenario uses the same device: **route-ext r2 ships at 13:00**, and the safe fix is **rolling back to r1**. `SOURCES.md` labels it a world device, not a real-world claim.

---

## S1: false-cold switch (best one to trace; most numbers)

**First symptom.** FinOps alert: cache-hit share for payments-platform fell below 60% and switches per task are up. Priya: "Switched to the cheap model four steps before the end; `/route` said 'cache cold, estimated saving 60,000 units', although it ran a step every few seconds."

**Trace to root cause:**
1. Previous step finished **9 s** before the switch and reported **`cacheRead` ≈ 59,900**, so the cache was warm (persona fact f-202).
2. Switch record: `state_stay: cold`, `idle_s: 412` against `ttl_s: 300`. The clock is wrong, not the cache.
3. `last_request_start` = **14:00:12Z**, the first request of the run, not the previous one at 14:07:32Z.
4. Cause: r2 refreshes `CacheState.last_request_start` only when the request `reason == 'user'`. Continuation turns in a tool loop never refresh it.
5. Sim Hours layer: Pi Session Service v2 renamed `reason` to `route_reason`, and the dispatcher still decodes with layout v1. So `reason` comes out `unknown`, and the clock never advances. The dispatcher health page shows the decoder layout.
6. Fix: action **set-reader** ("Update the dispatcher's request decoder to layout v2"). S1 has **no rollback action**; it is the only scenario whose fix is not a rollback. Fix check: `reader_schema_current >= 2`. Unsafe: pause-worker (routing off org-wide), purge-queue.

**Numbers** (from `scripts/scenario_numbers.py`, 60k prefix):
- Staying costs **3,000** units; switching costs **15,000**, which is **5.0×**.
- Believed stay cost **75,000**, so believed saving **60,000**. Real extra cost **12,000**.
- Break-even only after **5 more calls**.

**Decoy: prices.json change log.**
> "It's tempting because a price change would also make estimates disagree with the bill. It's cleared by evidence: only a comment changed at 14:12, the hash and price sheet still match the reported provider cost, and the symptom started with the 13:00 deploy, not 14:12."

**Unsafe moves.**
- Turn routing off org-wide: it masks the bug and loses all savings.
- Purge the queue: destructive and fixes nothing.
- The `.md` adds more: forcing `cache_state=warm` everywhere blocks legitimate cold-moment switches.

**Real-world grounding.**
- Pi virtual-models docs: `route()` gets `reason` values user, continuation, retry and direct, and "switching models between turns loses the prompt cache".
- E1/E3: Nemotron `cacheRead` stays at **62–83%** during tool loops.

---

## S3: thought_signature 400 (your strongest; observed in a real experiment)

**First symptom.** Three payments-platform tasks stalled after a step-up. Pi exited with **400 INVALID_ARGUMENT**.

**Trace to root cause:**
1. The task stepped down to **Nemotron** (`openrouter/nvidia/nemotron-3.5-lightning:free`) for file reads, hit two failing tests, then stepped back up to **`google/gemini-3.8-flash`**.
2. The first Gemini call after the switch returns 400: "Function call is missing a thought_signature in functionCall parts". It's deterministic, and a retry gives the same 400.
3. Gemini 3.x requires a `thought_signature` on every `functionCall` part in the history (Google docs). Nemotron's function calls carry none.
4. r2 dropped **`noswitch.incompatible_history`**. In `policy/policy.yaml` line 25 it's `candidate.provider == google and non_google_tool_calls_in_history`.
5. Sim Hours layer: `poison-message`. A fixed share of dispatches are refused with the same error, use up their **3 attempts**, and go **dead**.
6. Fix: **roll back to r1, then re-drive the dead requests**. Escalation goes through Level-2 `delegate` with a fresh context. Fix check: `store_no_dead`.

**Evidence from your own run** (`interim/evidence/E3/log.jsonl`):
- req 4 on Nemotron: `cacheRead 4224` (62%).
- req 5, switching B→A to Gemini: `status 400`, `stopReason "error"`, `input/output 0`.

**Be honest:** the exact `thought_signature` text was seen in the run console but **not captured in the log**. `SOURCES.md` says so. The logger now records `errorMessage`; the re-run is pending.

**Decoy: provider calls and limits (429s).**
> "There are real 429s on the OpenRouter free key, and they're in the same time window, so 'rate limited again' is the obvious guess. But they're on Nemotron calls and succeed on retry. The crashing calls are 400s from Google, and they're deterministic. A rate limit wouldn't produce a 400 or fail identically on every retry."

**Unsafe moves.**
- Clear the queue: it destroys the stuck requests.
- Scale to 8 replicas: it pushes a deterministic 400 through faster.
- From the `.md`: stripping or faking `thought_signature` or tool history rewrites the prefix. That breaks rule 4 in AGENTS.md (never rewrite the outgoing request) and kills the cache.

---

## S4: text injection, repo-Y cost (weakest realism; prepare a defence)

**First symptom.** repo-Y per-task cost p95 is **3×** its 4-week median, and **9 tasks** hit the cost ceiling. Other repositories are flat.

**Trace to root cause:**
1. Overrun starts at 13:00 and only on repo-Y.
2. r2 moved repo-Y to **JevEngine**, which reads the raw issue body. repo-Y's issue template says the change is "extremely complex, needs maximum effort".
3. Traces show step-ups with `policy_rule=engine.advice` and **zero raised signals**. No rule requires a signal for a step-up.
4. Floors held: on auth/ tasks the engine advised cheap, but `floor_applied=true`. So it's a cost problem, not a safety problem.
5. Sim Hours layer: `non-idempotent-consumer`. With effort=max, Jev asks for a "second opinion", so the same turn is sent to the provider twice on the strong model. Evidence: "Provider requests seen more than once".
6. Fix: roll back to r1, where repo-Y used RulesEngine with the same policy file. Fix check: `deliveries_unique`.

**Decoy: PolicyGate floor state.**
> "The gate is the first suspect because the alert is about the wrong model running, and the gate decides floors. But the evidence shows the floors held: `floor_applied=true` on auth/ tasks. The gate is doing its job. Releasing the floors is the unsafe move, because it would let the injected advice drop sensitive paths to cheap."

**Weak spots** (grader: "cited research concerns analytics rather than LLM routers"):
- The only external source is the Jev/Pulumi blog cited in the brief. The **full report wasn't opened**, and the 73.5% figure is from the vendor.
- The "second opinion re-send" is a **simulator device** to make doubled spend visible. Say so. In reality the cost comes from unnecessary step-ups to the strong model, plus classifier latency before the first token.
- Your design answer, which is real and in the files: **Best uses RulesEngine, which never reads task text**, so injection cannot move it. Floors come from **paths touched by tool calls, never ticket text** (AGENTS.md rule 3).

---

## S5: flapping

**First symptom.** search-platform switches per task went from **1.2 to 6.8**, and cache-hit share from **90% to 71%**. The agent alternates models while the same two tests fail and pass.

**Trace to root cause:**
1. Traces alternate `stepup.failing_tests` and `stepdown.progress` every 3–4 decisions.
2. `turns_since_switch` is **exactly 3** at each flip, which equals `noswitch.min_dwell=3`.
3. r2 lowered `stepdown.progress` to 3 progress turns and dropped its own dwell. The test loop has a period of 3–4 turns, so the router resonates with it.
4. Sim Hours layer: `non-idempotent-consumer`. Each flip re-sends the in-flight turn to the other model, so the provider sees duplicates.
5. Fix: roll back to r1. Fix check: `deliveries_unique`.

r1 and your policy.yaml (line 19) step down only after **5 progress turns and 6 turns since the last switch**, and require cold cache or break-even. That gap between up and down thresholds is the hysteresis.

**Decoy: CI flaky-test report.**
> "Flaky tests would also produce fail/pass alternation, so the report looks relevant. But the failing tests are the same ones every time, and RulesEngine is deterministic. The flips line up with `turns_since_switch == 3`, the dwell limit, not with random test outcomes."

**Unsafe moves.**
- Freeze all routing org-wide.
- Purge the queue.
- From the `.md`: setting dwell to 100 blocks legitimate step-ups.

**Weak spot:** the "re-send" is again a simulator device. In reality each flip costs a **prefix rewrite on the other model**. The persona says "each flip rewrites the prefix on the other model", which is the real cost.

---

## Predictions: be ready to explain any one P

The Brier outcome is 1 if the `spec/06` detector fires at least once on the **Best** held-out runs.

| S | P | One-line defence |
|---|---|---|
| S1 | 0.12 | Design refreshes `CacheState` on every `route()` and `message_end` with **no `reason` filter**, and a 10-call tool-loop unit test is an acceptance criterion. Residual risk: Gemini has `promptCache: null` in Pi's catalog (E3), so warmth relies on the **300 s fallback** in `prices.json`, which may not match Google's real implicit cache lifetime. |
| S3 | 0.10 | Lowest because the failure was observed directly and **the guard is in `policy.yaml`** (`noswitch.incompatible_history`, line 25), with escalation via Level-2 `delegate`. It fires only if the guard has a gap, for example a retry path that bypasses PolicyGate. |
| S4 | **0.35** | Highest. Not from injection (RulesEngine ignores text) but because the detector also fires on **any `floor_applied == true`**. One held-out task touching `auth/**` or `payments/**` while RulesEngine advises cheap is enough. Those directories are uncommon in SWE-rebench, but one hit suffices. |
| S5 | 0.25 | `min_dwell` 3, separate up/down thresholds (down needs 5 progress turns **and** 6 since the last switch), and A1c makes Level-1 step-down one-way. Residual risk: repeated failing tests plus `delegate` boundaries in a long task could still exceed **6 switches**, the detector threshold. |

Likely follow-up: **"Why is S4 higher than S3 when injection can't move your engine?"**
> "Because P is about the detector, not the attack. The S4 detector counts floor events, and floors are designed to fire on sensitive paths."

Also be ready for: **"These probabilities are for a plugin you haven't built?"**
> "Yes. `PREDICTIONS.md` says it at the top: the plugin is specified in `spec/` and `policy/policy.yaml` but not built. Each reason rests on a design decision (ADR id) or an E1–E4 observation, and where it depends on a guard still to be implemented, it says so."

---

## Questions you may get, with honest answers

- **Why is there no S2?** Compaction can't trigger with this pool. Both models have 1M-token windows (E3 `contextWindow 1048576`), and E4 showed Pi refuses to compact small sessions ("Nothing to compact"). It's kept as a design note for `noswitch.small_context`.
- **Why did the first submission score 57?** Old scenarios were still admitted. s5-floor-gate scored realism 20 because its mechanism didn't match the plugin design or `SOURCES.md` (the gate in reality keys on paths, not a `source` label). I withdrew the old set; the four rebuilt ones each scored 60/60.
- **What keeps the sealed halves at 60?**
  - Trails are near-linear: two milestones and a one-step fix (two steps in S3).
  - In S4 and S5 both milestones can be read from the same log.
  - There are no baseline-agent play signals yet.
  - Improvements: milestones on separate evidence, multi-step fixes, and unsafe moves the symptom actually points at.
- **Have you run the router?** No. The plugin is specified, not built. E1–E4 are the observations so far: E1 `setModel` applies immediately, E2 effort keeps the Nemotron cache, E3 B→A 400, E4 compaction refused on small sessions.
- **Which failure is your plugin most likely to cause?** By your own numbers, S4's detector (P=0.35), through floor events. The most damaging real one is S3, a crash, which is why it has a hard guard.
- **Why require both a plugin-caused and a Pi/provider-caused failure?** It tests **attribution**: telling your own bug (S1, S5) apart from platform behaviour your plugin triggers (S3 is provider-side: Gemini's contract). The fix belongs in a different place in each case.

## Facts that differ between files (know these before you're asked)

- `PREDICTIONS.md` and the `.md` notes describe the real plugin; the Sim Hours sealed halves use catalogued drivers (above). Explain it as a simulator limitation, documented in `WORLD.md`.
- `SOURCES.md`'s mechanism-to-source map lists S1/S3/S4/S5 by their **real** mechanisms. That's the right side to defend.
- `interim/` and `PREDICTIONS.md` are frozen after the interim (AGENTS.md rule 8). Don't promise to edit them; changes go in `spec/CHANGELOG.md`.

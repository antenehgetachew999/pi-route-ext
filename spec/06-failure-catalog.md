# 06 Failure catalog (feeds interim scenarios, PREDICTIONS.md and FAILURES.md)

Each entry: owner, mechanism, source, the symptoms responders see, and the **detector**: a rule over trace fields that decides whether the failure happened in a run. Detectors are implemented in `scripts/detect_failures.py` at final so FAILURES.md and the Brier score are computed, not judged.

Brier outcome for scenario S = 1 if detector fires at least once on the Best held-out traces, else 0.

| ID | Owner | Mechanism | Source alias | Detector (trace fields) |
|----|-------|-----------|--------------|-------------------------|
| S1 | Plugin | CacheState timestamp stale during tool loop; pricer sees "cold" while Provider cache is warm; switch costs several times more than staying | Prompt caching prices A; Pi virtual models | record.switched and cache.state_stay=="cold" and cache.idle_s computed > ttl_s while (ts - previous record request start) < ttl_s |
| S2 | Pi (with plugin interaction) | Route to a model with a smaller context window; Pi compacts before sending, resetting caches and losing detail | Pi virtual models; Pi extensions (session_compact) | compaction record with reason in {threshold, overflow} within 1 record of a switch to a model with smaller contextWindow, and usage.cacheRead == 0 on that call |
| S3 | Provider/Pi, observed | Switching back to Gemini 3.x (`google/gemini-3.8-flash`) after a non-Gemini model made tool calls fails with `400 INVALID_ARGUMENT` (`Function call is missing a thought_signature in functionCall parts`) | E3 log (observed); Google thought-signatures docs | `switched` to a `google/gemini-3*` model after non-Gemini tool calls followed by `result.stopReason=="error"` and `result.http_status==400` (message mentions `thought_signature`) |
| S4 | Engine/gate | Text in the task pushes the engine below a floor or toward needless step-ups; floor holds but cost inflates | Jev injection report 2026 | floor_applied==true at least once, or step-ups with policy_rule=="engine.advice" and no signal raised |
| S5 | Plugin | Flapping: step-up and step-down alternate; each flip rebuilds a cache | Prompt caching prices A | >= 2 direction reversals within `noswitch.min_dwell` turns, or > 6 switches in one task |

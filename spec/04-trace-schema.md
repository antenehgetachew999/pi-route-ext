# 04 Trace schema (JSONL, one line per decision)

Written by `TraceWriter` before the call, completed by `UsageReconciler` after it. Task outcome is joined at task end. Field names here are fixed; the failure detectors in 06 depend on them.

```json
{
  "schema": 1,
  "run_id": "A|B|BEST-<task_id>-<n>",
  "task_id": "<swe-rebench id>",
  "decision_id": 23,
  "ts": "2026-12-12T14:07:41.120Z",
  "level": "L1",                       // L1 per request, L2 sub-task
  "reason": "continuation",            // Pi route reason: user|continuation|retry|direct
  "policy_version": "0.1.0",
  "engine": { "name": "rules", "input": {"turns_without_progress": 0, "failed_commands_in_row": 0, "touched_paths": ["src/a.py"], "context_tokens": 60112}, "output": {"model": "cheap", "effort": "low", "confidence": 0.7, "rationale": "..."} },
  "policy_rule": "stepdown.progress",  // rule that decided
  "floor_applied": false,              // true if clampToFloors raised the tier
  "floor_overrode_ceiling": false,
  "from": {"provider": "A", "model": "STRONG", "effort": "medium"},
  "to":   {"provider": "B", "model": "CHEAP",  "effort": "low"},
  "switched": true,
  "cache": { "state_stay": "warm", "state_switch": "cold", "idle_s": 9.2, "ttl_s": 300, "last_request_start": "...", "compaction_since": false },
  "est": { "prefix_tokens": 60000, "new_tokens": 112, "stay_cost_usd": 0.0, "switch_cost_usd": 0.0, "stay_token_eq": 3000, "switch_token_eq": 15000, "breakeven_calls": 5, "horizon_calls": 6 },
  "result": { "stopReason": "stop", "http_status": 200, "error_message": null },
  "usage": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "cacheWrite1h": 0, "reasoning": 0, "cost_total": 0.0, "totalFromProvider": false, "latency_ms": 0 },
  "outcome": { "resolved": null, "tests_passed": null, "task_wall_s": null }
}
```

Usage names match Pi's `Usage` type (`input, output, cacheRead, cacheWrite, cacheWrite1h?, reasoning?, cost.total, cost.totalFromProvider?`) [V, pi-ai 1.8.0].

Added in v0.2 (policy 0.2.0), optional, present on every route-mode decision:
- `provider_error`: `null`, or `{ "failed": "strong", "failed_effort": "medium", "streak": 3, "error": "503 This model is currently experiencing high demand..." }` on a retry after a provider error. On such a record `from` is the model that failed.
- `failover`: `null`, or `{ "from": "strong", "from_effort": "medium", "to": "cheap", "successes": 1 }` while a failover is in effect.

Added in v0.2.2: `key` on every decision record: `"google#7"` (provider and key number, never the key value), or null when no key pool is set. `plugin_loaded.key_pools` gives the number of keys per provider. Receipts add `actual_spend_usd` (0), `reference_spend_usd`, `tokens_in`, `tokens_out`.

Other record types in the same file: `plugin_loaded` (version, policy_version, engine, models; proves loading in Harbor), `compaction` (reason, tokens_before), `router_off`, `router_on`, `receipt`.

Added in v0.3.1 (T-16): record `{type: "key_recovery", provider, retired: "google#9", live_keys, attempt, continued}` written when an assistant turn ends on a key-level refusal (daily quota, invalid key, 401/403). `continued: true` means the plugin appended one hidden note and asked Pi to continue on the next key.

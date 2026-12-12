# 03 Policy schema (`policy/policy.yaml`)

The policy is the only place rules live. It is readable by a non-engineer; POLICY.md explains each rule ID in plain words. A test fails if the rule IDs in POLICY.md and in code differ.

```yaml
version: "0.1.0"            # bump on any change; recorded in every trace
models:                     # tiers: higher = stronger
  strong: { provider: PROVIDER_A, id: STRONG_MODEL_ID, tier: 3 }
  cheap:  { provider: PROVIDER_B, id: CHEAP_MODEL_ID,  tier: 1 }
allowed_models: [strong, cheap]
pinned_default: strong      # model used by /route off and by config A
cost_ceiling_usd_per_task: 5.00
latency_target_ms_per_call: 60000

floors:                     # clamp LAST, from paths touched by tool calls
  - { id: floor.payments, glob: "payments/**", min_tier: 3 }
  - { id: floor.auth,     glob: "auth/**",     min_tier: 3 }

step_up:
  - { id: stepup.failed_cmds,  when: "failed_commands_in_row >= 2",       to_tier: +1 }
  - { id: stepup.failing_tests, when: "failing_test_runs_after_edit >= 2", to_tier: +1 }
  - { id: stepup.repeat_edit,  when: "same_region_edits_last_10 >= 3",    to_tier: +1 }
  - { id: stepup.no_progress,  when: "turns_without_progress >= 4",       to_tier: +1 }

step_down:
  - { id: stepdown.progress,   when: "progress_turns_in_row >= 5 and turns_since_switch >= 6", requires: "cold_cache or breakeven_met" }

no_switch:
  - { id: noswitch.min_dwell,     when: "turns_since_switch < 3" }
  - { id: noswitch.warm_cache,    when: "cache_warm and not breakeven_met" }
  - { id: noswitch.small_context, when: "candidate.contextWindow < context_tokens * 1.1" }
  - { id: noswitch.pinned,        when: "router_off" }
  - { id: noswitch.incompatible_history, when: "candidate.provider == google and non_google_tool_calls_in_history" }  # A1c; escalation goes to L2 delegate

provider_errors:            # v0.2 (CHANGELOG v0.2.1); route mode only; ids fixed by code
  - { id: retry.stay,      when: "provider_errors_in_row < 3" }
  - { id: retry.failover,  when: "provider_errors_in_row >= 3" }
  - { id: failover.return, when: "in_failover and successes_since_failover >= 2" }

switch_pricing:
  horizon_calls: 6          # k, expected remaining calls used for break-even
  margin_pct: 10            # require estimated saving above this margin
```

Provider-error rules run right after allowed models, only when Pi retries a provider error (5xx, 429, overload, timeout, dropped connection) or while a failover is in effect. A failover and its return skip `noswitch.min_dwell`, `noswitch.warm_cache` and the price check, and obey every other no-switch rule, the ceilings and floors. Variables: `provider_errors_in_row`, `in_failover`, `successes_since_failover` (kept by the router; Pi removes failed attempts from `messages`).

Rule evaluation order: pinned -> allowed models -> provider errors (v0.2) -> no-switch rules -> step-up -> engine advice (may lower tier only through a step_down rule) -> cost/latency ceilings (stop further step-ups) -> price check -> clampToFloors (last). If a floor and the cost ceiling conflict, the floor wins and the record says so (`floor_overrode_ceiling: true`).

Every rule that fires writes its ID to `policy_rule` in the trace.

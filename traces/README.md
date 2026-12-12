# traces/: decision records of the Best held-out runs

One JSONL file per held-out task, made by `python3 scripts/attach_outcomes.py runs/harbor/BEST/2026-12-12__17-50-43 traces/`. They are copies of `runs/harbor/BEST/2026-12-12__17-50-43/<task>/agent/route-ext/traces/*.jsonl` (route-ext 0.3.1, policy 0.4.0), the runs reported in RESULTS.md. The A and B traces stay under `runs/harbor/A/` and `runs/harbor/B/`.

**Record types** (schema in `spec/04-trace-schema.md`):
- `plugin_loaded`: plugin version, policy version, engine, mode, models, key pool sizes. It shows the plugin loaded in the Harbor run.
- `decision`: one per decision, including "stay". It holds:
  - `engine.input`: the signals the engine saw;
  - `engine.output`: model, effort, confidence, rationale;
  - `policy_rule`: the rule that fired, and `considered`;
  - `est`: the stay and switch cost estimates, and `cache`: the cache state;
  - `from` / `to` / `switched`;
  - `key`: a key label such as `google#7`, never a key value;
  - `result`: stop reason, HTTP status, error;
  - `usage`: input, cacheRead, cacheWrite and output as reported by the provider, plus latency;
  - `outcome`.
- `key_recovery`: a dead key was retired and the task continued (T-16).
- `receipt`: model mix, cost, cache hit rate, the ESTIMATE of the cost if pinned to A's model, actual spend ($0) and reference spend.

**Task outcome:** the plugin writes `outcome` as null, because the test result exists only after the agent stops. In these copies, `outcome` (`resolved`, `tests_passed`, `task_wall_s`) is filled from each trial's verifier files by `scripts/attach_outcomes.py`, and `outcome.source` names the file. Nothing else in the records is changed. The originals under `runs/` keep `outcome: null`.

**Replay:** `node scripts/replay.ts policy/policy.yaml traces/*.jsonl` re-runs the policy over these records.

# 01 Requirements with acceptance criteria

IDs R1-R9 are the brief's requirements. "Evidence" is the file that proves it at final grading.

| ID | Requirement | Acceptance criteria (testable) | Evidence |
|----|-------------|--------------------------------|----------|
| R1 | Policy separate from decision engine | `src/engines/*` has no import of `src/policy/*` or the policy file. Swapping engine = changing one config key. A test runs the same session fixture under both engines with the same policy file. | tests/test_engine_swap, DESIGN.md |
| R1b | No text in the task can push below a floor | Test: engine returns `cheap` for a session touching `payments/x.py`; gate output tier >= floor. Test with injected ticket text. | tests/test_floors |
| R2 | At least two engines, one with no LLM | `RulesEngine` (no LLM) and `JevEngine` (hosted decision model) implement `DecisionEngine`. Best config names its engine in README. | src/engines |
| R3 | Every switch priced before it happens | Before any change of physical model, `SwitchPricer` returns `{stay, switch}` from prefix tokens, cache state, prices incl. write premium. Both are in the trace. After the call, reported `cacheRead/cacheWrite/input/output` are in the same record. | traces/*.jsonl |
| R4 | At least two routing levels | L1: per request inside a session (virtual model `route()`). L2: sub-task in fresh context with a written spec. DESIGN.md states context and cost of each. | DESIGN.md, trace records with `level` |
| R5 | Context integrity | Plugin does not touch outgoing requests outside sub-task specs (test: payload hash unchanged by plugin in L1). Compaction marks cache cold (test). DESIGN.md states what a switch loses. | tests, DESIGN.md |
| R6 | Signals from the run itself | At least two signals (failed command, failing tests, repeated edits to same region, turns without progress) raise a step-up. Explicit step-down rule with dwell time. | policy.yaml, traces |
| R7 | Engineer can see and stop it | Per-decision record; `/route` explains latest decisions in plain words; end-of-task receipt (model mix, cost, cache hit rate, estimated cost of staying pinned to A, labelled ESTIMATE); one command turns routing off and pins one model. | /route output, receipts in runs/ |
| R8 | Traces | One JSONL record per decision with engine input/output, rule fired, estimates, usage, outcome. A replay tool re-runs a policy version over old traces. | traces/, scripts/replay |
| R9 | Pinned and tested platform | `VERSIONS.md` names Pi, Harbor, adapter. Experiment E1 records whether a model change takes effect at the next LLM call. A Harbor-run trace shows the plugin loaded (`plugin_loaded` record). | VERSIONS.md, interim/evidence/E1, traces |

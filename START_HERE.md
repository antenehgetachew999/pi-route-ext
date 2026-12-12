# TRP2 Week 1 kit: start here

Drop these folders into your Week 1 repository root (merge; do not rename). Order of use:
1. `PLAN.md`: the checklist, each task tagged M (manual), C (code), or both.
2. `experiments/`: E0-E4, run inside your throwaway container (`bash experiments/run_experiments.sh e1` etc.). They only log; they never change what Pi sends.
3. `spec/`: the single source of truth for interim and final (components, ADR table, policy schema, trace schema, switch-cost model, failure catalog with detectors).
4. `interim/`: world, scenarios S1-S5, SOURCES, ADMISSION template. `PREDICTIONS.md` is a DRAFT.
5. `AGENTS.md`: rules for your coding agent (spec-driven development).
6. `scripts/`: `switch_math.py` (reference numbers, self-tests) and `scenario_numbers.py` (every number in public halves).

## What changed from my earlier chat advice
- Level-1 routing now uses Pi's **virtual model `route()`**, not `pi.setModel` (documented per-request routing with `reason`, `previous`, router state; cross-provider allowed; no request rewriting).

## Verified vs not verified
Verified on 2026-12-08: Pi 1.8.0 type definitions (Usage fields, route signature, events, `Model.promptCache`), docs.pi.dev extensions and virtual-models pages, CLI flags, the experiment scripts typecheck against Pi 1.8.0, `switch_math.py` self-test passes, `analyze.py` works on a synthetic log.
NOT verified: any run against real providers (I cannot reach provider APIs from my sandbox), Sim Hours file format and Admission, Harbor install and the Pi adapter, OpenAI-style cache prices, whether `setModel` mid-run applies (E1 answers this), whether `ctx.compact()` inside a run works (E4 answers this).

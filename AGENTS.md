# AGENTS.md: rules for any coding agent working in this repo

Read `spec/00-constitution.md` first. This file is the short version. If the two disagree, the constitution wins.

## Non-negotiables
1. Policy is separate from engines. An engine returns advice `{model, effort, confidence, rationale}`. It never imports or reads `policy/policy.yaml`.
2. Floors are applied LAST, in code, by `clampToFloors()` in `src/policy/gate.ts`, after the engine's answer and after every other rule. Nothing may be returned from the gate that is below a floor.
3. Sensitivity (payments/, auth/) is derived from file paths touched by tool calls, never from ticket or prompt text.
4. Do not rewrite the outgoing request (`before_provider_request`, `context`, `context_with_system`, `before_agent_start` system prompt) except to build a sub-task spec. Any change near the front of the request is a cache miss.
5. Every decision, including "stay", writes exactly one JSONL record (`spec/04-trace-schema.md`). Every switch is priced before it happens and the provider-reported usage is logged after the call.
6. Compaction, idle gaps longer than the cache lifetime, and sub-task starts are cache-cold moments. Model them in `CacheState`.
7. Never put secrets in the repo. Keys come from environment variables inside the container only.
8. Never edit `HELDOUT.md`, `PREDICTIONS.md` or `interim/` after the interim commit. Spec changes go in `spec/CHANGELOG.md`.
9. Never tune on held-out ids. Freeze `policy/policy.yaml` (bump `version`) and tag the commit before running held-out tasks.

## Working method (spec-driven)
- One task per file in `tasks/T-xx.md`. Implement only what the task says. Tests come from its acceptance criteria.
- If the spec is wrong or silent, stop and propose a spec change; do not improvise in code.
- Before finishing a task, state in one sentence what the code does and where it stops holding. The owner must be able to explain it.

## Pinned platform
See `VERSIONS.md`. Pi package: `@earendil-works/pi-coding-agent`.

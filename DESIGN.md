# DESIGN: route-ext in one page

route-ext is a Pi 1.8.0 plugin that registers a virtual model, `router/auto`. Pi calls its `route()` before every model request, and route-ext answers with the physical model, effort and API key for that request. It does not edit what Pi sends.

```mermaid
flowchart LR
  Pi["Pi agent loop<br/>(request: reason, messages, failed attempt)"] --> R["route()<br/>src/index.ts"]
  R --> S["Signals<br/>src/signals.ts<br/>(from tool calls only)"]
  S --> E["Engine: advice only<br/>rules (no LLM) or Jev<br/>{model, effort, confidence, rationale}"]
  E --> G["PolicyGate<br/>src/policy/gate.ts<br/>policy.yaml rules in order"]
  P["SwitchPricer + CacheState<br/>stay vs switch cost"] --> G
  G --> F["clampToFloors()<br/>LAST"]
  F --> K["KeyPool<br/>src/keys/pool.ts<br/>which key pays"]
  K --> M["Physical model<br/>google/gemini-4-hydrogen<br/>or openrouter/nemotron"]
  M -->|message_end: provider usage| T["TraceWriter<br/>1 JSONL record per decision"]
  G --> T
  T --> RC["Receipt + /route<br/>replay.ts"]
```

## Request flow
1. **Signals** (`src/signals.ts`) are read from the run itself: failed commands, failing tests after an edit, repeated edits to the same region, turns without progress, and forward turns. Sensitivity (`payments/`, `auth/`) comes from file paths in tool calls, never from task text.
2. **The engine advises.** `RulesEngine` uses no LLM; `JevEngine` asks a hosted classifier. Engines cannot see `policy.yaml` (R1).
3. **The gate decides** by applying, in order:
   1. pinned mode (`/route off`);
   2. allowed models;
   3. provider errors;
   4. step-up rules;
   5. engine advice (it may raise the tier; it may lower it only when a step-down rule allows);
   6. no-switch rules (min dwell, warm cache, small context, incompatible history);
   7. ceilings;
   8. the price check for downward moves.

   Then `clampToFloors()` runs last, so nothing below a floor can come out (R1b).
4. **The switch is priced before it happens** (R3). `SwitchPricer` estimates the cost of staying and of switching from prefix tokens, cache state and prices. After the call, the provider's reported usage goes into the same record.

## Two routing levels (R4)

| Level | Context | Cost |
|---|---|---|
| L1, per request (`route()`) | Same session and history | The new model reads the whole prefix uncached once |
| L2, sub-task (`delegate` tool) | Fresh context built from a written spec (goal, files, acceptance) | Only the spec is sent, plus the sub-task's own calls |

L2 is the only place route-ext writes context. L2 was not used in any held-out run.

## What a switch loses (R5)
- **The old model's prompt cache.** The new model pays full input price on its first call.
- **Thinking blocks.** Pi drops the old model's thinking blocks.
- **The way back to Gemini.** Gemini 3.x needs a `thought_signature` on every earlier function call, so going back to Gemini after Nemotron has made tool calls returns a 400 (E3). `noswitch.incompatible_history` therefore makes L1 step-down one-way.
- **Compaction** resets every cache. `CacheState` treats compaction, idle gaps longer than the TTL, and sub-task starts as cold.

## Errors, keys and providers (tutors' free-key setup)

| Event | What happens | Where |
|---|---|---|
| 503, timeout, 429 "resource exhausted" | Pi retries (8 tries, 4 s base, 60 s max). Each retry goes through `route()` and takes the next key. On the 3rd error in a row, the next attempt uses the other provider's model (`retry.failover`). It comes back after 2 good answers, unless incompatible history blocks it. | `src/router.ts`, `policy.yaml provider_errors` |
| 429 daily quota or a bad key (Pi does not retry these) | The key is retired for the session. At `agent_before_settle`, one hidden note is appended and Pi continues on the next live key (T-16, at most 10 per task). | `src/keys/pool.ts`, `src/index.ts` |
| 413 or context overflow | Not handled; the task ends (KNOWN_GAPS 16) | n/a |
| Key choice | Keys are used in turn from a start offset hashed from the run id. Only the key on Pi's built-in provider is swapped (`registerProvider(name, {apiKey: "$ENV"})`), which keeps Gemini's signatures valid (E5). | `src/keys/pool.ts` |

## What is recorded, and replay (R7, R8)
- **Decision records.** Every decision, including "stay", writes one JSONL record with:
  - the engine's input and output;
  - the rule that fired and the rules considered;
  - the stay and switch estimates and the cache state;
  - `from`/`to`;
  - `key` (a label such as `google#7`, never a key value);
  - `provider_error` and `failover`;
  - the result (stop reason, HTTP status, error);
  - the usage the provider reported.
- **Other records:** `plugin_loaded`, `compaction`, `key_recovery`, `receipt`.
- **Receipt.** At the end of each task it shows the model mix, cost, cache hit rate and an ESTIMATE of the cost if pinned to strong, plus actual spend ($0) and reference spend at published prices.
- **Controls.** `/route` explains the latest decisions, and `/route off` pins one model.
- **Replay.** `scripts/replay.ts` re-runs any policy version over old traces.

## Keys and secrets
Keys exist only as environment variables (`GEMINI_API_KEY_1..n`, `OPENROUTER_API_KEY_1..n`). They come from `.env`, which git ignores, and are passed by name into the Harbor sandbox (`harbor_adapter/route_ext_agent.py`). The plugin refers to them by env var name only.

## Testing
- 72 unit tests cover the gate, floors, signals, pricing, provider errors, the key pool and quota recovery, and the plugin's registrations.
- Experiments E1–E5 ran on the real providers.
- Harbor runs on Daytona: three tuning tasks, then 5 held-out SWE-rebench tasks for each of A, B and Best (`RESULTS.md`).

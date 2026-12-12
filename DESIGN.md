# DESIGN: route-ext

route-ext is a Pi 1.8.0 plugin that registers a virtual model, `router/auto`. Pi calls its `route()` before every model request, and route-ext answers with the physical model, effort and API key for that request. It does not edit what Pi sends, with one exception: after a provider error that means a dead key (quota), it appends one hidden note at the end of the context so Pi continues on the next key (T-16, KNOWN_GAPS 20). The front of the request, and so the cache prefix, is never changed.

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

## Engines and their shared interface (R1, R2)
Both engines implement one interface (`src/types.ts`):

```ts
interface DecisionEngine { readonly name: string; advise(features: Features, context: EngineContext): Advice | Promise<Advice> }
interface Advice { model: "strong" | "cheap"; effort: "low" | "medium" | "high"; confidence: number; rationale: string }
```

- **`RulesEngine`** (`src/engines/rules.ts`, the Best engine) maps the signals to advice with no LLM. It never reads the task text.
- **`JevEngine`** (`src/engines/jev.ts`) asks a hosted classifier. It may read the task text and falls back to `RulesEngine` on error.
- Changing engine means changing one key, `engine:` in `config/route-ext.yaml`, with no policy change.
- An engine's answer is only advice. The gate can refuse it, and the floors clamp it last, so text in the task can at most raise the tier, never push it below a floor.

## Switch-cost model (R3; `src/pricing/pricer.ts`, spec/05)
For a prefix of P tokens, N new tokens and O expected output tokens, with base input price p, cache-read multiplier r, cache-write multiplier w and output price q per model:

```
stay(A)   = covered_A·r_A·p_A + (P+N−covered_A)·w_A·p_A + O·q_A     covered_A = P if A's cache is warm, else 0
switch(B) = covered_B·r_B·p_B + (P+N−covered_B)·w_B·p_B + O·q_B     covered_B > 0 only if B cached this prefix recently
```

- A cache is warm if the model's last request started less than 0.9 × its cache lifetime ago, with no compaction and no prefix change since (`src/pricing/cache-state.ts`).
- A step-down must pay back within `horizon_calls` (6) calls by at least `margin_pct` (10%): break-even `k* = (switch − stay) / (c_A − c_B)`, where c is the steady per-call cost. Otherwise it must happen when A's cache is already cold.
- **The cache-write premium w** multiplies only the uncached part, `(P + N − covered)·w·p`, so a cold switch charges the whole prefix at `w·p`. Both models here have w = 1.0 (Gemini implicit caching has no write charge; Nemotron `:free` bills $0), so there is no premium. With w = 1.25, a cold switch would cost 25% more on input.
- Both estimates go into every decision record (`est`), next to the usage the provider reported after the call.
- With the cheap model free (p_B = 0), any step-down pays on price alone. What decides is whether the step-down rule's progress condition is met.

**Estimates against reported usage** (`scripts/drift_report.py traces/*.jsonl`, output in `runs/analysis/drift_best.json`). This covers 127 of Best's 132 successful calls. The other 5 are the first call of each task, which has no prefix to estimate.

| Gemini 4 Hydrogen, 119 calls | Estimated | Reported |
|---|---|---|
| Input tokens | 4.41M | 4.20M |
| Cached tokens | 4.11M | 3.31M |
| Cost (reference prices) | $1.05 | $2.37 |

- Token counts are within 5%. The cost is underestimated by 56% (ratio 0.44; median error per call $0.003).
- Two causes. First, the estimate treats the whole prefix as cached when the cache is warm, but Gemini's implicit cache covered 81% of it: the uncached remainder adds about $0.89. Second, thinking tokens are billed as output, and the estimate does not model them: they add about $0.50 (39K estimated against 105K reported output tokens).
- Nemotron (8 calls) is free, so its cost error is $0. Its cache estimate was too high as well (253K estimated against 165K reported).
- Effect on decisions: the error makes staying on the strong model look cheaper than it is, so the estimator leans against switching. Example: copier decision 28 estimated stay at $0.0135 and switch at $0. With a free cheap model, the step-down pays from the first call either way.

**Worked switch** (copier decision 28, every figure traced to a trace line), and when a switch pays: `runs/analysis/switch_example.md`.

## Two routing levels (R4)

| Level | Context | Cost |
|---|---|---|
| L1, per request (`route()`) | Same session and history | The new model reads the whole prefix uncached once |
| L2, sub-task (`delegate` tool) | Fresh context built from a written spec (goal, files, acceptance) | Only the spec is sent, plus the sub-task's own calls |

L2 is the only place route-ext writes context. L2 was not used in any held-out run.

## What a switch loses (R5)
- **The old model's prompt cache.** The new model pays full input price on its first call.
- **Thinking blocks.** Pi drops the old model's thinking blocks.
- **The way back to Gemini.** Gemini 3.x and 4 need a `thought_signature` on every earlier function call, so going back to Gemini after Nemotron has made tool calls returns a 400 (E3). `noswitch.incompatible_history` therefore makes L1 step-down one-way.
- **Compaction** rewrites history and resets every cache. route-ext does not compact. It listens for Pi's `session_compact` event, calls `markCompaction()` and writes a `compaction` record. After that, `CacheState` treats every model's cache as cold (`compaction_since`), so the next stay is priced without cache reads. This is one of the cheap moments to switch. Idle gaps longer than the cache lifetime and sub-task starts are treated as cold too. No held-out run reached a compaction; their contexts stayed under 80K tokens of a 1M window.

## Does a model change take effect at the next LLM call? (R9, E1)
Yes. E1 (`interim/evidence/E1/`) called `pi.setModel()` during a run at `turnIndex: 1`, and the very next request (`req 1`) went to the new model, across providers (Gemini to OpenRouter). route-ext still uses the virtual model's `route()` instead, because it is asked before every request, with the request's reason and the failed attempt, and does not change the session's selected model. The traces show it applies at once: in each Best failover, the decision record's `to` model is the model whose usage is reported for that same call.

## Errors, keys and providers (tutors' free-key setup)

| Event | What happens | Where |
|---|---|---|
| 503, timeout, 429 "resource exhausted" | Pi retries (8 tries, 4 s base, 60 s max). Each retry goes through `route()` and takes the next key. On the 3rd error in a row, the next attempt uses the other provider's model (`retry.failover`). It comes back after 2 good answers, unless incompatible history blocks it. | `src/router.ts`, `policy.yaml provider_errors` |
| 429 daily quota or a bad key (Pi does not retry these) | The key is retired for the session. At `agent_before_settle`, one hidden note is appended and Pi continues on the next live key (T-16, at most 10 per task). | `src/keys/pool.ts`, `src/index.ts` |
| 413 or context overflow | Not handled; the task ends (KNOWN_GAPS 19) | n/a |
| Key choice | Keys are used in turn from a start offset hashed from the run id. Only the key on Pi's built-in provider is swapped (`registerProvider(name, {apiKey: "$ENV"})`), which keeps Gemini's signatures valid (E5). | `src/keys/pool.ts` |

## What is recorded and shown (R7, R8)
- **Decision records:** every decision, including "stay", writes one JSONL record. Fields are listed in `traces/README.md` and `spec/04-trace-schema.md`. Key values never appear; only labels like `google#7`.
- **Receipt:** at the end of each task, the model mix, cost, cache hit rate, the ESTIMATE of the cost had A's model been pinned, actual spend and reference spend.
- **Controls:** `/route` explains the latest decisions, and `/route off` pins one model.
- **Replay:** `scripts/replay.ts` re-runs a policy version over old traces.
- **Keys:** keys are read from environment variables in the sandbox only (`.env` is ignored by git).

## Testing
- 72 unit tests cover the gate, floors, signals, pricing, provider errors, the key pool and quota recovery, and the plugin's registrations.
- Experiments E1–E6 ran on the real providers (E5 and E6: key rotation keeps Gemini's history valid).
- Harbor runs on Daytona: three tuning tasks, then 5 held-out SWE-rebench tasks for each of A, B and Best (`RESULTS.md`).

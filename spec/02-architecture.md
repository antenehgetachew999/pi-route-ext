# 02 Architecture

Status key: DECIDED = locked for interim and final. TEST = decided, but an experiment must confirm before code depends on it.
Facts marked [V] were verified by reading Pi 1.8.0 type definitions or docs.pi.dev on 2026-12-08. Facts marked [3P] come from a third-party page and must be re-tested.

## 1. Components and names (use these names in the world, scenarios, code and traces)

| Component | File | Role |
|-----------|------|------|
| route-ext | src/index.ts | Pi extension entry; registers the virtual model, commands, hooks |
| RouterVirtualModel | src/router.ts | `pi.registerVirtualModel({provider:"router", id:"auto", route})`; Level-1 routing |
| SignalTracker | src/signals.ts | Counts failed commands, failing tests, repeated edits, no-progress turns; records touched paths |
| DecisionEngine (interface) | src/engines/types.ts | `advise(features) -> {model, effort, confidence, rationale}` |
| RulesEngine | src/engines/rules.ts | No LLM. Rules over session features. Primary engine |
| JevEngine | src/engines/jev.ts | Hosted decision model. Second engine |
| PolicyGate | src/policy/gate.ts | Reads policy.yaml; applies rules; `clampToFloors()` is the last step |
| SwitchPricer | src/pricing/pricer.ts | Stay vs switch estimate from prefix, cache state, prices |
| CacheState | src/pricing/cache-state.ts | Per-model last request start, covered prefix, compaction flag |
| SubtaskRunner / SpecBuilder | src/subtask/ | Level-2 routing: written spec, fresh context, own model |
| TraceWriter / UsageReconciler | src/trace/ | One JSONL record per decision; fills reported usage after the call |
| RouteCommand / Receipt | src/ui/ | `/route`, `/route off`, end-of-task receipt |
| policy.yaml / prices.json | policy/ | Versioned rules and dated price table |

## 2. Decision pipeline (every LLM request)

```
route(request, ctx)                      # Pi calls this before every request made with router/auto
  features   = SignalTracker.snapshot() + request.reason + context usage + cache state
  advice     = engine.advise(features)                       # advice only
  estimates  = SwitchPricer.price(current=request.previous.model, candidate=advice.model, ...)
  decision   = PolicyGate.decide(advice, estimates, features) # rules in policy.yaml
  final      = clampToFloors(decision, touchedPaths)         # LAST step, in code
  TraceWriter.begin(record)                                  # inputs, output, rule, estimates
  return { model: final.model, thinkingLevel: final.effort, state: newState }
message_end (assistant)  -> UsageReconciler fills reported usage into the record
agent_settled            -> receipt + task outcome record
```

## 3. Decisions (ADR table)

| # | Decision | Choice | Alternatives considered | Status |
|---|----------|--------|-------------------------|--------|
| A1 | Level-1 mechanism | **Virtual model `route()`**. Pi calls `route()` before every request; it returns `{model, thinkingLevel, state}`; `request.reason` is user, continuation, retry or direct; `request.previous` is the last physical model; `route()` may return a Promise. [V] | (a) `pi.setModel` between turns; (b) rewrite `model` in `before_provider_request` | DECIDED, supersedes earlier chat advice to use setModel. Reason: documented per-request routing, no request rewriting, cross-provider allowed. |
| A1b | Does a model change take effect at the next LLM call? | Virtual model: yes by design [V]. `pi.setModel` mid-run: **YES on Pi 1.8.0 (E1)** — `setModel` at `turnIndex: 1` switched `req 1` immediately across providers (`google -> openrouter`), disproving the `pi-model-staging` claim. | n/a | VERIFIED (E1). R9 answered; keep `route()` (A1) for `reason`/`previous`/state. |
| A1c | Cross-provider switching | Allowed through `route()` [V]. `A -> B` (`google -> openrouter`) succeeded, **but `B -> A` (`openrouter -> google/gemini-3.8-flash`) failed with `400 INVALID_ARGUMENT` (`missing a thought_signature in functionCall parts`)** after non-Gemini tool calls (E3). | | VERIFIED WITH CONSTRAINT (E3): block L1 switch back to Gemini after non-Gemini tool calls; use L2 `delegate`. |
| A2 | Engines | `RulesEngine` (no LLM, primary) + `JevEngine` (hosted). Same interface; selected by config key `engine:` | Logistic regression on session features (if time); LLM judge per step | DECIDED. Evidence: brief cites TwinRouterBench (features matched frontier judge at lower cost). |
| A3 | Policy format | YAML `policy/policy.yaml` with named rule IDs, plus POLICY.md in plain words; test asserts the ID sets are equal | JSON; TypeScript constants; Rego | DECIDED |
| A4 | Floors | `clampToFloors()` is the last call before returning; sensitivity from **paths touched in tool calls**, never from prompt text | Floors in engine; floors from ticket text | DECIDED |
| A5 | Switch cost | Log next-call stay and switch cost (required). Decide with amortised break-even over expected remaining calls k, plus margin and min dwell | Next-call-only decision | DECIDED, see 05 |
| A6 | Effort axis | Effort (`thinkingLevel`) is a separate decision output. On OpenRouter/Nemotron (`E2`), changing `low <-> high` kept the prompt cache intact (`cacheRead` grew to 84.9%). Google AI Studio unverified (`503`). | Assume effort changes are free | VERIFIED ON B (E2); Google pending |
| A7 | Cache lifetime source | `model.promptCache.short/long` in seconds from Pi's catalog [V], falling back to `policy/prices.json` when `promptCache` is `null` (observed for `gemini-3.8-flash` in E3); TTL measured from **request start** (`AssistantMessage.timestamp` is request start [V]). | Hard-coded TTL; TTL from response end | DECIDED (E3 fallback added) |
| A8 | Pi cache warming | Pi can refresh caches while idle (`cache_warming_decision` event) for tiers with a known lifetime [V]. CacheState treats a warmed entry as warm and logs warm refreshes | Ignore warming | TEST (E3) |
| A9 | Compaction | `session_before_compact` / `session_compact` mark the cache cold for all models (`E4` showed `ctx.compact()` on a 7.7k-token session errors with `"Nothing to compact (session too small)"` and does not fire `session_compact`). Rule `noswitch.small_context` blocks routing to a too-small window [V]. | Treat compaction as a normal event | DECIDED (E4 verified) |
| A10 | Level-2 routing | `delegate` tool: child `pi` process, written spec, own model, own cache. Child usage added to the parent session with `pi.appendUsage` [V] | In-process sub-session; Pi example subagent extension (starting point) | TEST (verify example) |
| A11 | Signals | step-up: failed command, failing tests, repeated edits to same region, turns without progress. Step-down: N consecutive progress turns AND dwell >= D AND (cold cache OR break-even met) | Single signal | DECIDED, thresholds tuned on non-held-out tasks |
| A12 | Off switch | `/route off` (command, runs while idle) calls `pi.setModel(pinned)`, selection leaves the virtual model. State is logged. `/route on` re-selects `router/auto` | Environment variable only | DECIDED |
| A13 | Traces | JSONL, one record per `route()` call (including stay). Decision record written before the call; usage filled after; outcome joined at task end by `scripts/join_traces.py` | Per-switch only | DECIDED, see 04 |
| A14 | Models and keys | Direct provider keys, two providers (one with explicit cache-write premium, one with automatic caching); one strong and one cheap model, price ratio >= 3 | Gateway | DECIDED; prices in `policy/prices.json` |
| A15 | Headless mode | Harbor runs are non-interactive, so `/route` is not available mid-run. Same explanations are written as `receipt.json` and trace records; `/route` reads the same trace file | Interactive only | TEST when Harbor adapter is installed |
| A16 | Evaluation | Harbor + SWE-rebench, A/B/Best on every held-out id, plugin frozen before ids arrive | Re-tune after seeing ids | DECIDED |

## 4. What a switch loses (for DESIGN.md, verify in E1/E3)
- The previous model's prompt cache is not readable by the new model; the first call on the new model rewrites the prefix at write price (if the provider charges a premium).
- Pi drops another model's thinking blocks after a switch [brief]; providers format tools and reasoning differently. **Observed (E3):** Gemini 3.x requires `thought_signature` on every `functionCall` part in history, so switching back to Gemini after a non-Gemini model made tool calls fails with `400 INVALID_ARGUMENT`.
- Switching back within the old model's cache lifetime may still hit its cache (E3 tests this).
- Compaction resets every cache and loses detail summarised away.

## 5. Open questions to close with experiments
Q1 setModel mid-run behaviour (E1). Q2 effort change vs cache (E2). Q3 switch A->B->A cache reuse and estimate vs reported (E3). Q4 compaction effect and Pi cache warming (E4, E3). Q5 how Harbor loads the plugin (Thursday).

# World: Copperline's agent platform (source for the Sim Hours world)

Names below match `spec/02-architecture.md`. Copy this into the Sim Hours world file through the Author page; do not rename components.

## The company
Copperline is a payments company in Toronto with 220 engineers. Most engineers run coding agents daily. The internal Tooling team standardised on Pi (small enough to read end to end). Every session used to run on one frontier model at default effort; the agent bill doubled in two quarters. The VP of Engineering wants a router that can be read, seen and switched off, and an honest answer about what it saves and costs in failed tasks.

## People and owners
| Role | Owns | Looks at |
|------|------|----------|
| Engineers (about 220) | Their sessions; they can run `/route` and `/route off` | `/route`, the end-of-task receipt |
| Tooling team (on-call rotation of 4) | route-ext plugin, `policy.yaml` (version in every trace), engines, `prices.json` | traces, dashboard, CI nightly eval |
| Platform Security | The list of sensitive path floors (`payments/**`, `auth/**`) | Policy changes touching floors |
| FinOps | Agent spend dashboard and budget alerts | Provider usage exports vs trace cost |
| VP of Engineering | Decision to keep or turn off routing | MEMO.md style summary |
| Provider A (strong model) and Provider B (cheap model) vendors | Models, prices, caches, usage reporting | Their status pages and billing exports |

## Systems
- Pi (pinned version, Node >= 22.19) running in a container per task. Extensions run with full machine access, so containers hold no personal credentials.
- route-ext: registers virtual model `router/auto` (Level 1, per request), the `delegate` tool (Level 2, sub-task with a written spec), `/route`, `/route off`, receipts.
- Engines: `RulesEngine` (no LLM) and `JevEngine` (hosted decision model). Policy: `policy.yaml`. Pricing: `SwitchPricer` + `CacheState` + `prices.json`.
- Traces: one JSONL record per decision, shipped to the log store; receipt per task.
- Cost dashboard "Agent spend": per team, per task, cache-hit share, switches per task, estimated cost of staying pinned to A (labelled estimate). Alerts: cost per task +25% week on week; cache-hit share below 60%; any task above the per-task cost ceiling.
- CI: nightly eval of A, B and Best on a fixed task set through Harbor; posts pass counts and cost to #agent-tooling.
- Gateway: none. Direct provider keys held in the container secret store.
- Slack: #agent-tooling (engineer complaints, alerts).

## Caches (as the world models them)
- Provider A (`google/gemini-3.8-flash`, `$0.75/MTok` input, `$3.75/MTok` output): implicit/automatic prompt caching (`0.1x` cache read = `$0.075/MTok`, no cache-write premium), `promptCache: null` in Pi's catalog (uses `prices.json` 300s TTL fallback). Requires `thought_signature` on every `functionCall` part in history.
- Provider B (`openrouter/nvidia/nemotron-3.5-lightning:free`, `$0.00` free tier): automatic prompt caching once past minimum prefix threshold (~6k–8k tokens, `cacheWrite: 0`, observed `62%`–`84.9%` cache read in E1/E2/E3); reasoning effort changes (`low <-> high`) preserve the cache; tight free-tier rate limits.
- A model cannot read another model's cache. Pi can refresh a cache while idle where it knows the lifetime.
- Compaction rewrites the history and resets the cache (only when session size exceeds Pi's compaction threshold).

## Where this world simplifies reality (for the interview)
In the Sim Hours file, route-ext is modelled as a worker with releases (r1, r2) and the request stream as a queue, because that is how the simulator injects a change; in reality `route()` runs in-process inside each Pi session and there is no queue. PolicyGate floors are keyed on the path class of files touched by tool calls (`payments`, `auth`), never on ticket text or task labels; in the v1.3.0 world file the gate holds on a request attribute (`source`), which stands in for the path class because the simulator gate needs a request attribute. One cheap and one strong model; fixed cache lifetimes; no gateway; no batching; no priority tiers; no per-request latency variance; tasks are single-repo SWE-style. Real providers change prices and cache rules, and Pi versions change event behaviour.

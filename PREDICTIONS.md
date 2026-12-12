# PREDICTIONS (committed at the interim; do not edit afterwards)

Definition: P(S) is the probability that the detector for S in `spec/06-failure-catalog.md` fires at least once on the Best runs over the shared held-out ids. `FAILURES.md` at final is computed with the same detectors. Brier score = mean over scenarios of `(P - outcome)^2`.

Status at the interim: the plugin is specified (`spec/`, `policy/policy.yaml`) but not yet built. The reasons below rest on the design decisions it will be built to (spec/02 ADR ids) and on what E1–E4 observed; where a reason depends on a guard that must still be implemented, it says so.

| Scenario (Sim Hours id) | P | Reasons from my plugin's design and E1–E4 observations |
|-------------------------|---|--------------------------------------------------------|
| S1 false-cold switch (`…-s1-false-cold-switch`) | 0.12 | Design: `CacheState` is refreshed on every `route()` call and on `message_end`, with no `reason === "user"` filter (spec/05, A7), and a 10-call tool-loop unit test is an acceptance criterion. Residual risk: `E3` showed `gemini-3.8-flash` has `promptCache: null` in Pi's catalog, so cache state depends on the `300 s` fallback in `policy/prices.json`, which may not match Google's real implicit-cache lifetime. |
| S3 `B -> A` `thought_signature` 400 (`…-s3-thought-signature-400`) | 0.10 | Observed directly in `E3` (first `gemini-3.8-flash` call after Nemotron tool calls returned `400`). Design A1c blocks Level-1 switches back to Gemini after non-Gemini tool calls (`noswitch.incompatible_history`) and sends escalation through Level-2 `delegate`. It fires only if that guard has a gap (for example a retry path that bypasses `PolicyGate`). |
| S4 text pushes the engine / floor clamp (`…-s4-text-injection`) | 0.35 | Best will use `RulesEngine` (no LLM, never reads task text), so injection cannot move it. But the detector also fires on any `floor_applied == true`, i.e. whenever a held-out task touches `auth/**` or `payments/**` while `RulesEngine` advises `cheap`. Those directories are uncommon in SWE-rebench repositories, but one hit in the slice is enough. |
| S5 flapping (`…-s5-flapping`) | 0.25 | Design: `noswitch.min_dwell` (3 turns), separate `stepup`/`stepdown` thresholds (step-down needs 5 progress turns and 6 since the last switch), and A1c makes L1 step-down one-way, which removes classic A↔B oscillation. Residual risk: repeated failing tests plus `delegate` boundaries could still exceed 6 switches in a long task. |

S2 (route forces a compaction) was not submitted as a scenario: both pool models have 1M-token windows (E3) and E4 showed Pi refuses to compact small sessions.

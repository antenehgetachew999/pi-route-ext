// DecisionEngine interface (spec/02 A2). Engines return advice {model, effort, confidence, rationale}.
// Rule R1: nothing under src/engines/ may import src/policy/ or read policy.yaml (tests/engine-swap enforces it).
export type { Advice, DecisionEngine, EngineContext, Features, ModelKey, Effort } from "../types.ts";

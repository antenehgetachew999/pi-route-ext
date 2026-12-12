// Shared logger and observers for experiments E1-E4. Logs raw facts only; no interpretation.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export function logPath(): string {
  return process.env.EXP_LOG ?? "interim/evidence/exp.jsonl";
}

export function log(rec: Record<string, unknown>): void {
  const p = logPath();
  mkdirSync(dirname(p), { recursive: true });
  appendFileSync(p, JSON.stringify({ t: Date.now(), ...rec }) + "\n");
}

/** "provider/id" -> [provider, id]; splits on the FIRST slash only, so ids that contain slashes survive. */
export function parseModel(spec: string | undefined): [string, string] | undefined {
  if (!spec) return undefined;
  const i = spec.indexOf("/");
  if (i < 0) return undefined;
  return [spec.slice(0, i), spec.slice(i + 1)];
}

/** Observe the facts every experiment needs. Never changes behaviour. */
export function attachObservers(pi: ExtensionAPI, exp: string): void {
  pi.on("session_start", async (event) => {
    log({ exp, ev: "session_start", reason: event.reason });
  });
  pi.on("turn_start", async (event) => {
    log({ exp, ev: "turn_start", turnIndex: event.turnIndex });
  });
  pi.on("turn_end", async (event) => {
    log({ exp, ev: "turn_end", turnIndex: event.turnIndex });
  });
  pi.on("model_select", async (event) => {
    log({
      exp, ev: "model_select", source: event.source,
      model: `${event.model.provider}/${event.model.id}`,
      previous: event.previousModel ? `${event.previousModel.provider}/${event.previousModel.id}` : null,
    });
  });
  pi.on("thinking_level_select", async (event) => {
    log({ exp, ev: "thinking_level_select", level: event.level, previous: event.previousLevel });
  });
  pi.on("before_provider_request", (event) => {
    const p: any = event.payload ?? {};
    log({
      exp, ev: "provider_request",
      payload_model: p.model ?? null,
      payload_keys: Object.keys(p),
      thinking: p.thinking ?? null,
      reasoning: p.reasoning ?? null,
      output_config: p.output_config ?? null,
      payload_bytes: JSON.stringify(p).length,
    });
    return undefined; // keep payload unchanged
  });
  pi.on("after_provider_response", (event) => {
    log({ exp, ev: "provider_response", status: event.status });
  });
  pi.on("message_end", async (event) => {
    const m: any = event.message;
    if (m?.role !== "assistant") return;
    log({
      exp, ev: "assistant_message",
      provider: m.provider, model: m.model, thinkingLevel: m.thinkingLevel ?? null,
      providerThinkingLevel: m.providerThinkingLevel ?? null,
      request_start: m.timestamp, stopReason: m.stopReason,
      // Provider error text (e.g. Gemini's thought_signature 400). Field name unverified offline; logs whichever exists.
      errorMessage: m.errorMessage ?? m.error ?? null,
      usage: m.usage ?? null,
    });
  });
  pi.on("session_before_compact", async (event) => {
    log({ exp, ev: "session_before_compact", reason: event.reason, willRetry: event.willRetry });
    return undefined;
  });
  pi.on("session_compact", async (event) => {
    log({ exp, ev: "session_compact", reason: event.reason, fromExtension: event.fromExtension });
  });
  pi.on("cache_warming_decision", (event) => {
    log({ exp, ev: "cache_warming_decision", warmCost: event.warmCost, missCost: event.missCost,
          continuationProbability: event.continuationProbability, action: event.action });
    return undefined; // do not override Pi's decision
  });
}

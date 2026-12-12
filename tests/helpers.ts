// Builders for fake Pi conversations. Shapes follow pi-ai 1.8.0 Message types.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPolicy, loadPrices, PACKAGE_ROOT } from "../src/config.ts";
import type { Msg } from "../src/signals.ts";
import type { RouterConfig } from "../src/config.ts";

export const STRONG = { provider: "google", model: "gemini-4-hydrogen" };
export const CHEAP = { provider: "openrouter", model: "nvidia/nemotron-3.5-lightning:free" };

export const policy = () => loadPolicy(join(PACKAGE_ROOT, "policy/policy.yaml"));
export const prices = () => loadPrices(join(PACKAGE_ROOT, "policy/prices.json"));

export class Convo {
  msgs: Msg[] = [];
  private n = 0;
  t: number;
  constructor(start = Date.parse("2026-12-12T14:00:00Z")) { this.t = start; }

  user(text: string): this { this.msgs.push({ role: "user", content: text, timestamp: this.t }); return this; }

  /** One assistant response on `who`, with optional tool calls and their results. */
  turn(who: { provider: string; model: string }, tools: { name: string; args: Record<string, unknown>; isError?: boolean; out?: string }[] = [], o: { prefix?: number; cacheRead?: number; output?: number; thinking?: boolean; at?: number; cost?: number } = {}): this {
    if (o.at !== undefined) this.t = o.at;
    const prefix = o.prefix ?? 20_000;
    const cacheRead = o.cacheRead ?? 0;
    const content: any[] = [];
    if (o.thinking) content.push({ type: "thinking", thinking: "..." });
    content.push({ type: "text", text: "working" });
    const calls = tools.map((tl) => ({ type: "toolCall", id: `c${++this.n}`, name: tl.name, arguments: tl.args }));
    content.push(...calls);
    this.msgs.push({
      role: "assistant", content, provider: who.provider, model: who.model, thinkingLevel: "medium",
      usage: { input: prefix - cacheRead, output: o.output ?? 300, cacheRead, cacheWrite: 0, cost: { total: o.cost ?? 0.001 } },
      stopReason: tools.length ? "toolUse" : "stop", timestamp: this.t, durationMs: 2000,
    });
    tools.forEach((tl, i) => this.msgs.push({
      role: "toolResult", toolCallId: calls[i]!.id, toolName: tl.name, isError: !!tl.isError,
      content: [{ type: "text", text: tl.out ?? (tl.isError ? "error" : "ok") }], timestamp: this.t + 500,
    }));
    this.t += 3000;
    return this;
  }

  wait(seconds: number): this { this.t += seconds * 1000; return this; }
}

export function tmpDir(): string { return mkdtempSync(join(tmpdir(), "route-ext-")); }

export function readJsonl(file: string): any[] {
  return readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

export function testConfig(over: Partial<RouterConfig> = {}): RouterConfig {
  return {
    engine: "rules", mode: "route",
    policy_file: join(PACKAGE_ROOT, "policy/policy.yaml"), prices_file: join(PACKAGE_ROOT, "policy/prices.json"),
    trace_dir: tmpDir(), receipt_dir: tmpDir(), run_id: "BEST-test-1", task_id: "test",
    jev: { classifier: "openrouter/~typesafe/jev-latest", fallback_classifier: "typesafe/jev-latest", every_n_turns: 3, include_task_text: true, task_text_chars: 4000, timeout_ms: 1000 },
    delegate: { timeout_s: 60 },
    ...over,
  };
}

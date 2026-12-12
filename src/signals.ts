// SignalTracker: computes Features from the conversation Pi passes to route().
// Everything is derived from the message list on every call, so there is no counter that a
// missed event can leave stale (the S1 lesson). Definitions are in POLICY.md ("Signals").
import type { Effort, Features, ModelKey } from "./types.ts";

/** Minimal structural view of Pi's messages (pi-ai Message), so tests need no Pi install. */
export interface MsgToolCall { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown>; thoughtSignature?: string }
export type Msg =
  | { role: "system"; content: unknown; timestamp?: number }
  | { role: "user"; content: string | { type: string; text?: string }[]; timestamp?: number }
  | {
      role: "assistant";
      content: ({ type: "text"; text: string } | { type: "thinking"; thinking: string } | MsgToolCall)[];
      provider: string;
      model: string;
      thinkingLevel?: string;
      usage: { input: number; output: number; cacheRead: number; cacheWrite: number; cost?: { total: number } };
      stopReason: string;
      errorMessage?: string;
      timestamp: number;
      durationMs?: number;
    }
  | { role: "toolResult"; toolCallId: string; toolName: string; content: { type: string; text?: string }[]; isError: boolean; timestamp?: number };

export type AssistantMsg = Extract<Msg, { role: "assistant" }>;
export type ToolResultMsg = Extract<Msg, { role: "toolResult" }>;

export const EDIT_TOOLS = new Set(["edit", "write"]);
const PATH_TOOLS = new Set(["read", "edit", "write", "grep", "find", "ls"]);
/** Commands treated as test runs. */
export const TEST_COMMAND = /\b(pytest|py\.test|python3? -m (pytest|unittest)|tox|nox|(npm|pnpm|yarn)( run)? test|jest|vitest|mocha|go test|cargo test|mvn( -\S+)* test|gradle(w)? test|\.\/gradlew test|rspec|phpunit|make (test|check)|ctest|bun test|deno test)\b/;
/** Failure markers in test output, for runners that exit 0 on failure. */
const TEST_FAILED_TEXT = /\b\d+ (failed|errors?)\b|^FAILED\b|^FAIL\b|Tests failed|AssertionError/m;

export interface ToolEvent {
  turn: number;           // index of the assistant message that made the call
  name: string;
  args: Record<string, unknown>;
  isError: boolean;
  text: string;
  isTest: boolean;
  testFailed: boolean;
}

export function isAssistant(m: Msg): m is AssistantMsg { return m.role === "assistant"; }

/** Successful assistant responses (errors and aborts carry no usable model state). */
export function responses(messages: readonly Msg[]): AssistantMsg[] {
  return messages.filter(isAssistant).filter((m) => m.stopReason !== "error" && m.stopReason !== "aborted");
}

export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c: any) => (c?.type === "text" ? c.text ?? "" : "")).join("\n");
  return "";
}

export function taskText(messages: readonly Msg[]): string {
  const first = messages.find((m) => m.role === "user");
  return first ? textOf(first.content) : "";
}

/** Pair each tool call with its result, in conversation order. */
export function toolEvents(messages: readonly Msg[]): ToolEvent[] {
  const results = new Map<string, ToolResultMsg>();
  for (const m of messages) if (m.role === "toolResult") results.set(m.toolCallId, m);
  const out: ToolEvent[] = [];
  let turn = -1;
  for (const m of messages) {
    if (!isAssistant(m)) continue;
    turn++;
    for (const c of m.content) {
      if (c.type !== "toolCall") continue;
      const r = results.get(c.id);
      if (!r) continue; // call still running or result missing
      const text = textOf(r.content);
      const cmd = c.name === "bash" ? String(c.arguments?.command ?? "") : "";
      const isTest = c.name === "bash" && TEST_COMMAND.test(cmd);
      out.push({
        turn, name: c.name, args: c.arguments ?? {}, isError: r.isError, text,
        isTest, testFailed: isTest && (r.isError || TEST_FAILED_TEXT.test(text)),
      });
    }
  }
  return out;
}

/** Normalise a path to repo-relative form (strip cwd prefix and ./). */
export function normalizePath(p: string, cwd: string): string {
  let s = p.trim().replace(/^["']|["']$/g, "");
  if (cwd && s.startsWith(cwd.endsWith("/") ? cwd : cwd + "/")) s = s.slice(cwd.length + (cwd.endsWith("/") ? 0 : 1));
  return s.replace(/^\.\//, "");
}

/** Paths touched by tool calls: path arguments of file tools, plus path-like words in bash commands. */
export function touchedPaths(events: readonly ToolEvent[], cwd: string): string[] {
  const set = new Set<string>();
  for (const e of events) {
    if (PATH_TOOLS.has(e.name) && typeof e.args.path === "string") set.add(normalizePath(e.args.path, cwd));
    if (e.name === "bash" && typeof e.args.command === "string") {
      for (const w of e.args.command.split(/[\s;|&<>()=]+/)) {
        const t = w.replace(/^["']|["']$/g, "");
        if (t.includes("/") && !t.startsWith("-") && !/^[a-z]+:\/\//.test(t)) set.add(normalizePath(t, cwd));
      }
    }
  }
  return [...set].sort();
}

export interface SignalOptions {
  reason: Features["reason"];
  cwd: string;
  /** Map a physical (provider, id) to a policy model key. */
  keyOf: (provider: string, id: string) => ModelKey | null;
  /** Context size from Pi, when known. */
  contextTokens?: number | null;
  /** Provider id that needs its own thought signatures on tool calls (E3). */
  signatureProvider?: string;
}

export function computeFeatures(messages: readonly Msg[], o: SignalOptions): Features {
  const resp = responses(messages);
  const last = resp.at(-1);
  const events = toolEvents(messages);
  const assistantCount = messages.filter(isAssistant).length;

  // failed_commands_in_row: latest bash results that failed, counted back to the last success.
  let failedInRow = 0;
  for (const e of [...events].reverse()) {
    if (e.name !== "bash") continue;
    if (e.isError) failedInRow++; else break;
  }

  // failing_test_runs_after_edit: failing test runs that followed an edit, since the last passing run.
  let failingAfterEdit = 0;
  let editedSinceTest = false;
  for (const e of events) {
    if (EDIT_TOOLS.has(e.name) && !e.isError) editedSinceTest = true;
    if (e.isTest) {
      if (!e.testFailed) failingAfterEdit = 0;
      else if (editedSinceTest) failingAfterEdit++;
      editedSinceTest = false;
    }
  }

  // same_region_edits_last_10: most edits to one file among the last 10 edit/write calls.
  const lastEdits = events.filter((e) => EDIT_TOOLS.has(e.name) && typeof e.args.path === "string").slice(-10);
  const perFile = new Map<string, number>();
  for (const e of lastEdits) {
    const p = normalizePath(String(e.args.path), o.cwd);
    perFile.set(p, (perFile.get(p) ?? 0) + 1);
  }
  const sameRegion = Math.max(0, ...perFile.values());

  // Per-turn view: a turn is one assistant response and the results of its tool calls.
  const byTurn = new Map<number, ToolEvent[]>();
  for (const e of events) byTurn.set(e.turn, [...(byTurn.get(e.turn) ?? []), e]);
  const turns = [...Array(assistantCount).keys()];
  const clean = (t: number) => (byTurn.get(t) ?? []).every((e) => !e.isError && !e.testFailed);
  const forward = (t: number) => (byTurn.get(t) ?? []).some((e) => (EDIT_TOOLS.has(e.name) && !e.isError) || (e.isTest && !e.testFailed));

  let progressInRow = 0;
  for (const t of [...turns].reverse()) { if (clean(t)) progressInRow++; else break; }
  let withoutProgress = 0;
  for (const t of [...turns].reverse()) { if (forward(t)) break; withoutProgress++; }
  // Policy 0.3.0: forward-progress turns among the last 6 (reads alone are exploration, not progress).
  const forwardLast6 = turns.slice(-6).filter(forward).length;

  // turns_since_switch: responses since the physical model last changed.
  let sinceSwitch = 0;
  if (last) {
    for (const m of [...resp].reverse()) {
      if (m.provider === last.provider && m.model === last.model) sinceSwitch++; else break;
    }
  }

  const sigProvider = o.signatureProvider ?? "google";
  const nonGoogleToolCalls = resp.some((m) => m.provider !== sigProvider && m.content.some((c) => c.type === "toolCall"));

  const lastUsage = last?.usage;
  const ctxFromUsage = lastUsage ? lastUsage.input + lastUsage.cacheRead + lastUsage.cacheWrite + lastUsage.output : 0;

  const current = last ? o.keyOf(last.provider, last.model) : null;
  const ofCurrent = last ? resp.filter((m) => m.provider === last.provider && m.model === last.model && m.durationMs) : [];
  const meanLatency = ofCurrent.length ? ofCurrent.reduce((s, m) => s + (m.durationMs ?? 0), 0) / ofCurrent.length : 0;

  return {
    reason: o.reason,
    turn_index: assistantCount,
    current,
    current_effort: (last?.thinkingLevel as Effort | undefined) ?? null,
    context_tokens: o.contextTokens ?? ctxFromUsage,
    touched_paths: touchedPaths(events, o.cwd),
    failed_commands_in_row: failedInRow,
    failing_test_runs_after_edit: failingAfterEdit,
    same_region_edits_last_10: sameRegion,
    turns_without_progress: withoutProgress,
    progress_turns_in_row: progressInRow,
    forward_turns_last_6: forwardLast6,
    turns_since_switch: sinceSwitch,
    non_google_tool_calls_in_history: nonGoogleToolCalls,
    task_cost_usd: messages.filter(isAssistant).reduce((s, m) => s + (m.usage?.cost?.total ?? 0), 0),
    mean_latency_ms: Math.round(meanLatency),
  };
}

/** Short summary of the latest tool calls for engines that want it. */
export function recentTools(messages: readonly Msg[], n = 6): string[] {
  return toolEvents(messages).slice(-n).map((e) => `${e.name}${e.isTest ? "(test)" : ""}:${e.isError || e.testFailed ? "error" : "ok"}`);
}

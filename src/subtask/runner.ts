// SubtaskRunner (Level 2): runs a child `pi` process on the written spec with its own model and
// cache, reads its JSON event stream, and returns the final text plus summed usage. The parent
// adds that usage to its session with pi.appendUsage (A10) and writes an L2 trace record.

export interface ExecLike {
  (command: string, args: string[], options?: { cwd?: string; timeout?: number; signal?: AbortSignal }): Promise<{ stdout: string; stderr: string; code: number; killed: boolean }>;
}

export interface SummedUsage {
  input: number; output: number; cacheRead: number; cacheWrite: number; reasoning: number; totalTokens: number;
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number; totalFromProvider: boolean };
}

export interface SubtaskResult {
  ok: boolean;
  exitCode: number;
  text: string;
  usage: SummedUsage;
  responses: number;
  touched: string[];
  stderrTail: string;
}

export function emptyUsage(): SummedUsage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, totalFromProvider: true } };
}

/** Parse Pi's JSON mode stream (strict JSONL, split on LF only; docs/json.md). */
export function parseJsonStream(stdout: string): { text: string; usage: SummedUsage; responses: number; touched: string[] } {
  const usage = emptyUsage();
  let text = "";
  let responses = 0;
  let anyUsage = false;
  const touched = new Set<string>();
  for (const raw of stdout.split("\n")) {
    const line = raw.replace(/\r$/, "").trim();
    if (!line.startsWith("{")) continue;
    let rec: any;
    try { rec = JSON.parse(line); } catch { continue; }
    if (rec.type !== "message_end" || rec.message?.role !== "assistant") continue;
    const m = rec.message;
    responses++;
    const u = m.usage;
    if (u) {
      anyUsage = true;
      usage.input += u.input ?? 0; usage.output += u.output ?? 0; usage.cacheRead += u.cacheRead ?? 0;
      usage.cacheWrite += u.cacheWrite ?? 0; usage.reasoning += u.reasoning ?? 0; usage.totalTokens += u.totalTokens ?? 0;
      usage.cost.input += u.cost?.input ?? 0; usage.cost.output += u.cost?.output ?? 0; usage.cost.cacheRead += u.cost?.cacheRead ?? 0;
      usage.cost.cacheWrite += u.cost?.cacheWrite ?? 0; usage.cost.total += u.cost?.total ?? 0;
      usage.cost.totalFromProvider &&= !!u.cost?.totalFromProvider;
    }
    for (const c of m.content ?? []) {
      if (c.type === "toolCall" && typeof c.arguments?.path === "string") touched.add(c.arguments.path);
    }
    const t = (m.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
    if (t) text = t;
  }
  if (!anyUsage) usage.cost.totalFromProvider = false;
  return { text, usage, responses, touched: [...touched] };
}

export interface RunArgs {
  exec: ExecLike;
  spec: string;
  provider: string;
  model: string;
  effort: string;
  cwd: string;
  timeout_s: number;
  signal?: AbortSignal;
  /** Binary to run; tests use a fake. */
  piBin?: string;
}

export async function runSubtask(a: RunArgs): Promise<SubtaskResult> {
  const args = [
    "-p", "--mode", "json", "--no-session", "--no-extensions",
    "--model", `${a.provider}/${a.model}`, "--thinking", a.effort,
    a.spec,
  ];
  const r = await a.exec(a.piBin ?? "pi", args, { cwd: a.cwd, timeout: a.timeout_s * 1000, signal: a.signal });
  const parsed = parseJsonStream(r.stdout);
  return {
    ok: r.code === 0 && !r.killed,
    exitCode: r.code,
    text: parsed.text,
    usage: parsed.usage,
    responses: parsed.responses,
    touched: parsed.touched,
    stderrTail: r.stderr.slice(-2000),
  };
}

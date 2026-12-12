// Level 2 (R4, A10) and the plugin entry: R5 (no request rewriting), R7 (/route), R9 (plugin_loaded).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildSpec, specPaths } from "../src/subtask/spec-builder.ts";
import { parseJsonStream, runSubtask } from "../src/subtask/runner.ts";
import { policy, readJsonl, tmpDir } from "./helpers.ts";

const stream = [
  JSON.stringify({ type: "session", version: 3, id: "x" }),
  JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "toolCall", id: "1", name: "edit", arguments: { path: "a.py" } }], usage: { input: 1000, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 1050, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, totalFromProvider: true } } } }),
  JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Done: fixed a.py" }], usage: { input: 200, output: 20, cacheRead: 900, cacheWrite: 0, totalTokens: 1120, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, totalFromProvider: true } } } }),
].join("\n");

test("SpecBuilder writes goal, files, constraints, acceptance and a report request", () => {
  const s = buildSpec({ goal: "Make test_x pass", files: ["./src/a.py"], acceptance: ["pytest tests/test_x.py passes"] });
  for (const part of ["## Goal", "Make test_x pass", "- ./src/a.py", "## Done when", "## Report"]) assert.ok(s.includes(part), part);
  assert.deepEqual(specPaths({ goal: "g", files: ["./src/a.py"] }), ["src/a.py"]);
});

test("JSON stream parser sums usage over all responses and keeps the final text", () => {
  const p = parseJsonStream(stream);
  assert.equal(p.responses, 2);
  assert.equal(p.usage.input, 1200);
  assert.equal(p.usage.cacheRead, 900);
  assert.equal(p.text, "Done: fixed a.py");
  assert.deepEqual(p.touched, ["a.py"]);
});

test("runSubtask calls a child pi in JSON mode with its own model and no extensions", async () => {
  let seen: string[] = [];
  const r = await runSubtask({
    exec: async (cmd, args) => { seen = [cmd, ...args]; return { stdout: stream, stderr: "", code: 0, killed: false }; },
    spec: "SPEC", provider: "openrouter", model: "nvidia/nemotron-3.5-lightning:free", effort: "medium", cwd: "/repo", timeout_s: 5,
  });
  assert.equal(r.ok, true);
  assert.deepEqual(seen.slice(0, 6), ["pi", "-p", "--mode", "json", "--no-session", "--no-extensions"]);
  assert.ok(seen.includes("openrouter/nvidia/nemotron-3.5-lightning:free"));
  assert.equal(seen.at(-1), "SPEC");
});

/** Minimal fake of Pi's ExtensionAPI that records registrations. */
function fakePi() {
  const handlers: Record<string, Function[]> = {};
  const reg: any = { vm: null, tools: [] as any[], commands: {} as Record<string, any>, usage: [] as any[], providers: [] as any[] };
  const pi: any = {
    on: (ev: string, h: Function) => { (handlers[ev] ??= []).push(h); return () => {}; },
    registerVirtualModel: (d: any) => { reg.vm = d; },
    registerTool: (t: any) => reg.tools.push(t),
    registerProvider: (name: string, cfg: any) => reg.providers.push({ name, cfg }),
    registerCommand: (n: string, o: any) => { reg.commands[n] = o; },
    setModel: async () => true,
    appendUsage: (u: any) => reg.usage.push(u),
    exec: async () => ({ stdout: "", stderr: "", code: 0, killed: false, truncated: false }),
  };
  return { pi, handlers, reg };
}

test("R5: the plugin registers no handler that can rewrite the outgoing request", async () => {
  const dir = tmpDir();
  process.env.ROUTE_EXT_TRACE_DIR = join(dir, "traces");
  process.env.ROUTE_EXT_RECEIPT_DIR = join(dir, "runs");
  const { default: routeExt } = await import("../src/index.ts");
  const { pi, handlers, reg } = fakePi();
  routeExt(pi);
  for (const ev of ["before_provider_request", "context", "context_with_system", "before_agent_start"]) {
    assert.equal(handlers[ev], undefined, `${ev} handler registered`);
  }
  assert.equal(reg.vm.provider, "router");
  assert.equal(reg.vm.id, "auto");
  assert.ok(reg.tools.some((t: any) => t.name === "delegate"));
  assert.ok(reg.commands.route);

  // R9: plugin_loaded is written at session start; R7: /route explains in plain words.
  const notes: string[] = [];
  const ctx: any = { cwd: dir, hasUI: true, ui: { notify: (t: string) => notes.push(t) }, modelRegistry: { find: () => ({ id: "m", provider: "p", contextWindow: 1e6 }) }, getContextUsage: () => null };
  for (const h of handlers.session_start!) await h({ type: "session_start", reason: "startup" }, ctx);
  await reg.commands.route.handler("", ctx);
  assert.match(notes.at(-1)!, /no decisions yet|policy/);
  // Key pools swap only the key, by env var NAME; a key value never reaches registerProvider.
  for (const p of reg.providers) {
    assert.deepEqual(Object.keys(p.cfg), ["apiKey"]);
    assert.match(p.cfg.apiKey, /^\$(GEMINI|OPENROUTER)_API_KEY(_\d+)?$/);
  }
  const files = readdirSync(join(dir, "traces"));
  assert.equal(files.length, 1);
  const first = readJsonl(join(dir, "traces", files[0]!))[0];
  assert.equal(first.type, "plugin_loaded");
  assert.equal(first.policy_version, policy().version);
  assert.ok(existsSync(join(dir, "traces")));
  delete process.env.ROUTE_EXT_TRACE_DIR; delete process.env.ROUTE_EXT_RECEIPT_DIR;
});

test("T-16: a daily-quota error retires the key and asks Pi for one continuation; none when no key is left", async () => {
  const dir = tmpDir();
  process.env.ROUTE_EXT_TRACE_DIR = join(dir, "traces");
  process.env.ROUTE_EXT_RECEIPT_DIR = join(dir, "runs");
  const saved = Object.fromEntries(Object.keys(process.env).filter((k) => /^(GEMINI|OPENROUTER)_API_KEY/.test(k)).map((k) => [k, process.env[k]]));
  for (const k of Object.keys(saved)) delete process.env[k];
  process.env.GEMINI_API_KEY_1 = "a"; process.env.GEMINI_API_KEY_2 = "b";
  try {
    const { default: routeExt } = await import("../src/index.ts");
    const { pi, handlers, reg } = fakePi();
    routeExt(pi);
    const ctx: any = { cwd: dir, hasUI: false, modelRegistry: { find: (provider: string, id: string) => ({ id, provider, contextWindow: 1e6 }) }, getContextUsage: () => null };
    for (const h of handlers.session_start!) await h({ type: "session_start", reason: "startup" }, ctx);
    const quota = { role: "assistant", provider: "google", stopReason: "error", errorMessage: "429 You exceeded your current quota, please check your plan and billing details" };
    const settle = async () => (await handlers.agent_before_settle![0]!({ type: "agent_before_settle" }, ctx));
    // overload is not a key problem: no continuation
    await handlers.message_end![0]!({ message: { ...quota, errorMessage: "503 high demand" } });
    assert.equal(await settle(), undefined);
    await handlers.message_end![0]!({ message: quota });
    const r = await settle();
    assert.equal(r.continue, true);
    assert.equal(r.entries.length, 1, "one hidden note appended at the end");
    assert.equal(r.entries[0].type, "custom_message");
    assert.equal(r.entries[0].display, false);
    assert.equal(await settle(), undefined, "one continuation per refusal");
    // Pi's continuation request is routed (and takes the other key); that key also refuses:
    // the pool is now empty, so the run is allowed to end.
    await reg.vm.route({ reason: "continuation", messages: [{ role: "user", content: "fix it", timestamp: 0 }] }, ctx);
    await handlers.message_end![0]!({ message: quota });
    assert.equal(await settle(), undefined);
    const recs = readJsonl(join(dir, "traces", readdirSync(join(dir, "traces"))[0]!)).filter((r: any) => r.type === "key_recovery");
    assert.deepEqual(recs.map((r: any) => [r.continued, r.live_keys]), [[true, 1], [false, 0]]);
    assert.ok(!JSON.stringify(recs).includes('"a"'), "no key value in the trace");
  } finally {
    delete process.env.GEMINI_API_KEY_1; delete process.env.GEMINI_API_KEY_2;
    Object.assign(process.env, saved);
    delete process.env.ROUTE_EXT_TRACE_DIR; delete process.env.ROUTE_EXT_RECEIPT_DIR;
  }
});

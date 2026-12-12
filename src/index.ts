// route-ext: Pi extension entry (spec/02 section 1). Registers the virtual model `router/auto`
// (Level 1), the `delegate` tool (Level 2), the `/route` command, and the trace/receipt hooks.
// It never rewrites outgoing requests (AGENTS rule 4): no before_provider_request, context,
// context_with_system or before_agent_start handler is registered here.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { PACKAGE_ROOT, loadConfig, loadPolicy, loadPrices } from "./config.ts";
import { JevEngine, type ClassifyFn } from "./engines/jev.ts";
import { RulesEngine } from "./engines/rules.ts";
import { clampToFloors } from "./policy/gate.ts";
import { KEY_PREFIX, KeyPool, MAX_KEY_RECOVERIES, isKeyDead, keyEnvNames, startOffset, type KeyChoice } from "./keys/pool.ts";
import { Router } from "./router.ts";
import { computeFeatures, type Msg } from "./signals.ts";
import { buildSpec, specPaths } from "./subtask/spec-builder.ts";
import { runSubtask } from "./subtask/runner.ts";
import { TraceWriter, type DecisionRecord } from "./trace/writer.ts";
import { buildReceipt, explain, receiptText } from "./ui/receipt.ts";
import type { Decision, DecisionEngine, ModelKey } from "./types.ts";

const PKG_VERSION: string = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")).version;
export const ROUTER_PROVIDER = "router";
export const ROUTER_ID = "auto";

export default function routeExt(pi: ExtensionAPI) {
  const config = loadConfig();
  const policy = loadPolicy(config.policy_file);
  const prices = loadPrices(config.prices_file);
  const sessionId = config.run_id ?? `session-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;

  let latestCtx: ExtensionContext | null = null;
  let writer: TraceWriter | null = null;
  let router: Router | null = null;
  let receiptFrom = 0;

  // Key pools (CHANGELOG v0.2.2): one per provider that has keys in the environment. Applied by swapping
  // the key on Pi's built-in provider, so Gemini history keeps its thought signatures (E5).
  const pools = new Map<string, KeyPool>();
  for (const [provider, prefix] of Object.entries(KEY_PREFIX)) {
    const envs = keyEnvNames(prefix, process.env);
    if (envs.length) pools.set(provider, new KeyPool(provider, envs, startOffset(config.run_id ?? sessionId)));
  }
  const lastKey = new Map<string, KeyChoice>();
  let keyRecovery: { provider: string; retired: string } | null = null;  // T-16
  const KEY_RECOVERY_NOTE = "The previous model request failed with a provider error (API key quota) and produced no output. Continue the task from where you left off.";
  let keyRecoveries = 0;
  const useKey = (provider: string): KeyChoice | null => {
    const pool = pools.get(provider);
    if (!pool || pool.size === 0) return null;
    const k = pool.pick();
    if (!k) return null;  // every key retired: the last key stays registered and the provider's error is recorded
    pi.registerProvider(provider, { apiKey: "$" + k.env });
    lastKey.set(provider, k);
    return k;
  };

  const physical = (ctx: ExtensionContext, key: ModelKey) => {
    const m = policy.models[key]!;
    const model = ctx.modelRegistry.find(m.provider, m.id);
    if (!model) throw new Error(`route-ext: ${m.provider}/${m.id} (${key}) is not in Pi's catalog`);
    return model;
  };

  const getWriter = (cwd: string): TraceWriter => {
    if (!writer) {
      const dir = isAbsolute(config.trace_dir) ? config.trace_dir : resolve(cwd, config.trace_dir);
      writer = new TraceWriter(join(dir, `${sessionId}.jsonl`));
    }
    return writer;
  };

  // Jev reaches the hosted classifier through Pi's model registry, using whichever context is current.
  const jevClassify: ClassifyFn = async (state, questions, signal) => {
    const ctx = latestCtx;
    if (!ctx) throw new Error("no context yet");
    const find = (spec: string) => {
      const i = spec.indexOf("/");
      return ctx.modelRegistry.findOfType("classifier", spec.slice(0, i), spec.slice(i + 1));
    };
    const model = find(config.jev.classifier) ?? find(config.jev.fallback_classifier);
    if (!model) throw new Error(`classifier ${config.jev.classifier} not in catalog`);
    return (await ctx.modelRegistry.classify(model, { state: state as any, questions: questions as any }, { signal })) as any;
  };

  const engine: DecisionEngine = config.engine === "jev"
    ? new JevEngine({
        classify: jevClassify, strong: "strong", cheap: "cheap",
        every_n_turns: config.jev.every_n_turns, include_task_text: config.jev.include_task_text,
        task_text_chars: config.jev.task_text_chars, timeout_ms: config.jev.timeout_ms,
      })
    : new RulesEngine({ strong: "strong", cheap: "cheap" });

  const getRouter = (ctx: ExtensionContext): Router => {
    if (!router) {
      const contextWindows: Record<ModelKey, number> = {};
      const ttl_s: Record<ModelKey, number> = {};
      for (const key of Object.keys(policy.models)) {
        const m = ctx.modelRegistry.find(policy.models[key]!.provider, policy.models[key]!.id) as any;
        contextWindows[key] = m?.contextWindow ?? 0;
        const pc = m?.promptCache;
        ttl_s[key] = typeof pc?.short === "number" && pc.short > 0 ? pc.short : prices.models[key]?.cache_lifetime_s ?? 300;
      }
      router = new Router({ policy, prices, config, engine, writer: getWriter(ctx.cwd), sessionId, contextWindows, ttl_s });
    }
    return router;
  };

  const say = (ctx: ExtensionContext, text: string) => {
    // ui.notify shows text to the engineer without adding it to the model's context (no cache miss).
    if (ctx.hasUI) ctx.ui.notify(text, "info");
    else process.stderr.write(text + "\n");
  };

  // ---- Level 1: the virtual model ------------------------------------------------------------
  pi.registerVirtualModel<{ n: number }>({
    provider: ROUTER_PROVIDER,
    id: ROUTER_ID,
    name: "Router (route-ext)",
    thinkingLevels: ["low", "medium", "high"],
    // Shown before the first response only; both pool models have ~1M windows (E3: contextWindow 1048576).
    contextWindow: 1_000_000,
    async route(request, ctx) {
      latestCtx = ctx;
      const r = getRouter(ctx);
      const out = await r.route({
        reason: request.reason,
        messages: request.messages as unknown as Msg[],
        cwd: ctx.cwd,
        now_ms: Date.now(),
        contextTokens: ctx.getContextUsage()?.tokens ?? null,
        signal: request.signal,
        failed: request.failed ? {
          provider: request.failed.model.provider, id: request.failed.model.id,
          thinkingLevel: request.failed.thinkingLevel ?? null,
          stopReason: request.failed.message?.stopReason ?? null, errorMessage: request.failed.message?.errorMessage ?? null,
        } : null,
      });
      // A failed attempt's key may be out of quota: retire it before choosing the next one.
      if (request.failed) {
        const prev = lastKey.get(request.failed.model.provider);
        if (prev) pools.get(prev.provider)?.reportFailure(prev.env, request.failed.message?.errorMessage);
      }
      const model = physical(ctx, out.key);
      const k = useKey(model.provider);
      out.record.key = k?.label ?? null;
      return { model, thinkingLevel: out.effort, state: { n: out.record.decision_id } };
    },
  });

  // ---- UsageReconciler: provider-reported usage into the pending decision ---------------------
  pi.on("message_end", async (event) => {
    const m: any = event.message;
    if (m?.role !== "assistant") return;
    writer?.reconcile(m);
    // T-16: a key-level refusal (daily quota, bad key) is not retried by Pi, so it would end the task.
    // Retire the key now; agent_before_settle below asks for one continuation on the next key.
    if (m.stopReason === "error" && isKeyDead(m.errorMessage)) {
      const prev = lastKey.get(m.provider);
      if (prev) {
        pools.get(prev.provider)?.reportFailure(prev.env, m.errorMessage);
        keyRecovery = { provider: prev.provider, retired: prev.label };
      }
    } else if (m.stopReason !== "error") {
      keyRecovery = null;
    }
  });

  // T-16: continue past a key-level refusal while the pool still has live keys (at most
  // MAX_KEY_RECOVERIES times). Pi continues only when the context does not end on an assistant turn,
  // so one hidden note is APPENDED (never inserted earlier: the cached prefix stays the same); pi-ai
  // drops the errored assistant turn from the request.
  pi.on("agent_before_settle", async (event: any, ctx) => {
    if (!keyRecovery) return;
    const rec = keyRecovery;
    keyRecovery = null;
    const live = pools.get(rec.provider)?.live ?? 0;
    const continued = live > 0 && keyRecoveries < MAX_KEY_RECOVERIES;
    if (continued) keyRecoveries++;
    getWriter(ctx.cwd).write({ type: "key_recovery", provider: rec.provider, retired: rec.retired, live_keys: live, attempt: keyRecoveries, continued });
    if (!continued) return;
    return {
      entries: [...(event?.entries ?? []), { type: "custom_message", customType: "route-ext-key-recovery", content: KEY_RECOVERY_NOTE, display: false }],
      continue: true,
    };
  });

  pi.on("session_start", async (event, ctx) => {
    latestCtx = ctx;
    // Every pooled provider gets a key before the first request (Jev's classifier uses openrouter).
    for (const p of pools.keys()) useKey(p);
    getWriter(ctx.cwd).write({
      type: "plugin_loaded", plugin: "route-ext", version: PKG_VERSION, session_id: sessionId,
      run_id: config.run_id, task_id: config.task_id, reason: event.reason,
      policy_version: policy.version, prices_as_of: prices.as_of, engine: engine.name, mode: config.mode,
      models: policy.models, cwd: ctx.cwd,
      key_pools: Object.fromEntries([...pools].map(([p, pool]) => [p, pool.size])),
    });
  });

  // A9: compaction rewrites history and resets every cache.
  pi.on("session_compact", async (event, ctx) => {
    getRouter(ctx).markCompaction(Date.now());
    getWriter(ctx.cwd).write({ type: "compaction", reason: event.reason, will_retry: event.willRetry, from_extension: event.fromExtension, tokens_before: (event.compactionEntry as any)?.tokensBefore ?? null });
  });

  // Receipt at the end of each settled run (also written to a file for headless Harbor runs, A15).
  pi.on("agent_settled", async (event, ctx) => {
    if (!writer) return;
    writer.flushPending("settled");
    const records = writer.done.slice(receiptFrom);
    receiptFrom = writer.done.length;
    if (!records.length) return;
    const receipt = buildReceipt(records, prices, event.aborted);
    writer.write({ ...receipt, session_id: sessionId });
    const dir = isAbsolute(config.receipt_dir) ? config.receipt_dir : resolve(ctx.cwd, config.receipt_dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${sessionId}.receipt.json`), JSON.stringify(buildReceipt(writer.done, prices, event.aborted), null, 2));
    say(ctx, receiptText(receipt));
  });

  pi.on("session_shutdown", async () => { writer?.flushPending("shutdown"); });

  // ---- /route, /route off, /route on (R7, A12) ---------------------------------------------------
  pi.registerCommand("route", {
    description: "Explain the router's latest decisions; `/route off` pins the strong model, `/route on` resumes routing",
    getArgumentCompletions: (prefix) => ["off", "on", "receipt"].filter((x) => x.startsWith(prefix)).map((x) => ({ value: x, label: x })),
    handler: async (args, ctx) => {
      latestCtx = ctx;
      const w = getWriter(ctx.cwd);
      const arg = args.trim();
      if (arg === "off") {
        const ok = await pi.setModel(physical(ctx, policy.pinned_default));
        if (router) router.routerOff = true;
        w.write({ type: "router_off", session_id: sessionId, pinned: policy.models[policy.pinned_default], ok });
        say(ctx, ok ? `Routing off: pinned to ${policy.models[policy.pinned_default]!.id}. Use /route on to resume.` : "Could not pin the model (no credentials?).");
        return;
      }
      if (arg === "on") {
        const v = ctx.modelRegistry.find(ROUTER_PROVIDER, ROUTER_ID);
        const ok = v ? await pi.setModel(v) : false;
        if (router) router.routerOff = false;
        w.write({ type: "router_on", session_id: sessionId, ok });
        say(ctx, ok ? "Routing on (router/auto)." : "Could not select router/auto.");
        return;
      }
      if (arg === "receipt") { say(ctx, receiptText(buildReceipt(w.done, prices, false))); return; }
      const last = w.done.slice(-10);
      say(ctx, last.length
        ? [`route-ext ${PKG_VERSION}, policy ${policy.version}, engine ${engine.name}, mode ${config.mode}`, ...last.map(explain)].join("\n")
        : `route-ext ${PKG_VERSION}: no decisions yet. Select the model router/auto to route.`);
    },
  });

  // ---- Level 2: delegate a sub-task with a written spec (A10, R4) ----------------------------
  pi.registerTool({
    name: "delegate",
    label: "Delegate sub-task",
    description:
      "Run a self-contained sub-task in a fresh agent session with its own model, from a written spec. " +
      "Use for a well-defined piece of work (e.g. 'make test X pass in file Y') that does not need this conversation. " +
      "The sub-agent sees only the spec you write, not this conversation.",
    promptSnippet: "delegate: run a self-contained sub-task from a written spec in a fresh session",
    parameters: Type.Object({
      goal: Type.String({ description: "What the sub-task must achieve, in one or two sentences." }),
      files: Type.Optional(Type.Array(Type.String(), { description: "Repository paths the sub-task should start from." })),
      context: Type.Optional(Type.String({ description: "Facts from this session the sub-task needs (errors, decisions)." })),
      acceptance: Type.Optional(Type.Array(Type.String(), { description: "How the sub-task knows it is done." })),
      tier: Type.Optional(Type.Union([Type.Literal("strong"), Type.Literal("cheap")], { description: "Preferred model; policy and floors may override." })),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      latestCtx = ctx;
      const r = getRouter(ctx);
      const w = getWriter(ctx.cwd);
      const spec = buildSpec(params);
      // Model for the sub-task: requested tier (default cheap), then floors over the spec's files
      // AND the parent's touched paths, because the child cannot be clamped mid-run.
      const parentFeatures = computeFeatures(parentMessages(ctx), { reason: "direct", cwd: ctx.cwd, keyOf: r.keyOf });
      const touched = [...new Set([...specPaths(params), ...parentFeatures.touched_paths])];
      const wanted: ModelKey = params.tier === "strong" ? "strong" : "cheap";
      const base: Decision = { model: policy.allowed_models.includes(wanted) ? wanted : policy.pinned_default, effort: "medium", policy_rule: "delegate.l2", considered: [], floor_applied: false, floor_overrode_ceiling: false, escalate_l2: false, floor_conflict: null };
      const decision = clampToFloors(base, touched, policy);
      const m = policy.models[decision.model]!;
      const started = Date.now();
      const res = await runSubtask({ exec: (c, a, o) => pi.exec(c, a, o), spec, provider: m.provider, model: m.id, effort: decision.effort, cwd: ctx.cwd, timeout_s: config.delegate.timeout_s, signal });
      if (res.responses > 0) {
        pi.appendUsage({ kind: "subagent", provider: m.provider, model: m.id, usage: res.usage as any, note: `route-ext delegate (${res.responses} responses)` });
      }
      const rec: DecisionRecord = {
        type: "decision", schema: 1, run_id: config.run_id ?? sessionId, task_id: config.task_id, session_id: sessionId,
        decision_id: -(w.done.filter((d) => d.level === "L2").length + 1),
        ts: new Date(started).toISOString(), level: "L2", reason: "direct", mode: config.mode,
        policy_version: policy.version, prices_as_of: prices.as_of,
        engine: { name: "none", input: { ...parentFeatures, touched_paths: touched, spec_chars: spec.length, goal: params.goal.slice(0, 200) }, output: null },
        policy_rule: decision.policy_rule, considered: decision.considered, floor_applied: decision.floor_applied,
        floor_overrode_ceiling: false, floor_conflict: null, escalate_l2: false,
        from: null, to: { provider: m.provider, model: m.id, effort: decision.effort }, switched: false,
        cache: { state_stay: null, state_switch: "cold", idle_s: null, ttl_s: null, last_request_start: null, compaction_since: false, stale_prefix: false },
        est: null,
        result: { stopReason: res.ok ? "stop" : "error", http_status: null, error_message: res.ok ? null : `exit ${res.exitCode}: ${res.stderrTail.slice(-300)}` },
        usage: { input: res.usage.input, output: res.usage.output, cacheRead: res.usage.cacheRead, cacheWrite: res.usage.cacheWrite, cacheWrite1h: 0, reasoning: res.usage.reasoning, cost_total: res.usage.cost.total, totalFromProvider: res.usage.cost.totalFromProvider, latency_ms: Date.now() - started },
        outcome: { resolved: null, tests_passed: null, task_wall_s: null },
      };
      w.complete(rec);
      const header = `Sub-task on ${m.id} ${res.ok ? "finished" : `failed (exit ${res.exitCode})`}; ${res.responses} responses, $${res.usage.cost.total.toFixed(4)}.`;
      return {
        content: [{ type: "text" as const, text: `${header}\n\n${res.text || "(no summary returned)"}` }],
        details: { model: `${m.provider}/${m.id}`, floor_applied: decision.floor_applied, responses: res.responses, cost_usd: res.usage.cost.total },
      };
    },
  });

  /** The parent session's messages on the current branch, from its stored entries. */
  function parentMessages(ctx: ExtensionContext): Msg[] {
    try {
      return ctx.sessionManager.getBranch().filter((e: any) => e?.type === "message").map((e: any) => e.message) as Msg[];
    } catch {
      return [];
    }
  }
}

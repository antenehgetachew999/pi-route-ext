// PolicyGate: turns engine advice into a decision using policy.yaml (spec/03 evaluation order).
//   pinned -> allowed models -> provider-error retry / failover return (v0.2.0) -> step-up -> engine advice (lowering only through a step_down rule)
//   -> no-switch rules -> cost/latency ceilings (stop step-ups) -> price check -> clampToFloors (LAST)
// Every rule id that decides is written to `policy_rule`. clampToFloors is the last call before a
// decision leaves this module; nothing returned from decide() can be below a floor (constitution).
import { providerConstants } from "../config.ts";
import { test } from "./expr.ts";
import type { Decision, Effort, Estimate, GateInput, ModelKey, Policy } from "../types.ts";

/**
 * Decision ids written by code rather than declared in policy.yaml. POLICY.md must list these
 * plus every policy.yaml id (tests/policy-doc.test.ts asserts the sets are equal).
 */
export const BUILTIN_RULE_IDS = [
  "stay", "engine.advice", "policy.allowed_models", "ceiling.cost", "ceiling.latency", "price.never_pays",
  "baseline.pin", "delegate.l2",
] as const;

// ---- floors ----------------------------------------------------------------------------------

/** Glob to RegExp: `**` any depth, `*` within one segment, `?` one character. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") { re += ".*"; i++; if (glob[i + 1] === "/") i++; }
    else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/**
 * A floor glob matches a path at the repository root or below any folder, so `payments/**`
 * covers `payments/x.py` and `src/payments/x.py`. Over-matching is the safe direction.
 */
export function floorMatches(glob: string, path: string): boolean {
  const re = globToRegExp(glob);
  const parts = path.split("/");
  for (let i = 0; i < parts.length; i++) if (re.test(parts.slice(i).join("/"))) return true;
  // A bare folder reference ("payments" or "payments/") also counts as touching it.
  const dir = glob.replace(/\/\*\*$/, "");
  return parts.includes(dir);
}

export interface FloorResult { min_tier: number; floor_id: string | null; matched: string[] }

export function floorFor(policy: Policy, touchedPaths: readonly string[]): FloorResult {
  let best: FloorResult = { min_tier: 0, floor_id: null, matched: [] };
  for (const f of policy.floors) {
    const hits = touchedPaths.filter((p) => floorMatches(f.glob, p));
    if (hits.length && f.min_tier > best.min_tier) best = { min_tier: f.min_tier, floor_id: f.id, matched: hits };
  }
  return best;
}

/** Lowest allowed model at or above a tier; the strongest allowed model if none reaches it. */
export function modelForTier(policy: Policy, tier: number): ModelKey {
  const allowed = policy.allowed_models.map((k) => ({ k, t: policy.models[k]!.tier })).sort((a, b) => a.t - b.t);
  return (allowed.find((m) => m.t >= tier) ?? allowed.at(-1)!).k;
}

/**
 * Clamp LAST (A4). Raises the decision to the floor's tier when a touched path matches a floor.
 * Never lowers anything. Called by decide() as its final step and by the L2 delegate tool.
 */
export function clampToFloors(d: Decision, touchedPaths: readonly string[], policy: Policy, blockedByCeiling = false): Decision {
  const floor = floorFor(policy, touchedPaths);
  const tier = policy.models[d.model]!.tier;
  if (!floor.floor_id || tier >= floor.min_tier) return d;
  return {
    ...d,
    model: modelForTier(policy, floor.min_tier),
    considered: [...d.considered, d.policy_rule],
    policy_rule: floor.floor_id,
    floor_applied: true,
    floor_overrode_ceiling: blockedByCeiling,
  };
}

// ---- decide ----------------------------------------------------------------------------------

/** The other allowed model for a failover: the closest tier to `from` (with two models, the other one). */
export function otherModel(policy: Policy, from: ModelKey): ModelKey | null {
  const t = policy.models[from]?.tier ?? 0;
  const others = policy.allowed_models.filter((k) => k !== from && policy.models[k]);
  others.sort((a, b) => Math.abs(policy.models[a]!.tier - t) - Math.abs(policy.models[b]!.tier - t));
  return others[0] ?? null;
}

/**
 * Rules that still block an availability switch (failover or its return): every no-switch rule
 * except the cost/stability ones (pinned is handled earlier; min_dwell and warm_cache are skipped),
 * then the cost and latency ceilings for an upward move.
 */
function availabilityBlock(inp: GateInput, policy: Policy, consts: Set<string>, from: ModelKey, to: ModelKey):
  { rule: string; escalate: boolean; ceiling: boolean } | null {
  const upward = policy.models[to]!.tier > policy.models[from]!.tier;
  for (const r of policy.no_switch) {
    if (r.id === "noswitch.pinned" || r.id === "noswitch.min_dwell" || r.id === "noswitch.warm_cache") continue;
    if (test(r.when, ruleVars(inp, policy, to, inp.estimates[to]), consts)) {
      return { rule: r.id, escalate: upward && r.id === "noswitch.incompatible_history", ceiling: false };
    }
  }
  const f = inp.features;
  if (upward && f.task_cost_usd >= policy.cost_ceiling_usd_per_task) return { rule: "ceiling.cost", escalate: false, ceiling: true };
  if (upward && f.mean_latency_ms > policy.latency_target_ms_per_call) return { rule: "ceiling.latency", escalate: false, ceiling: true };
  return null;
}

function ruleVars(inp: GateInput, policy: Policy, candidate: ModelKey | null, est: Estimate | undefined) {
  const f = inp.features;
  const cm = candidate ? policy.models[candidate]! : undefined;
  const cacheWarm = inp.cacheStay?.warm ?? false;
  return {
    ...f,
    // Optional in records written before policy v0.2.0 (replay); neutral defaults.
    provider_errors_in_row: f.provider_errors_in_row ?? 0,
    in_failover: f.in_failover ?? false,
    successes_since_failover: f.successes_since_failover ?? 0,
    forward_turns_last_6: f.forward_turns_last_6 ?? 0,
    cache_warm: cacheWarm,
    cold_cache: !cacheWarm,
    breakeven_met: est?.breakeven_met ?? false,
    router_off: inp.routerOff,
    candidate_context_window: candidate ? inp.contextWindows[candidate] ?? 0 : 0,
    candidate: { provider: cm?.provider ?? "", id: cm?.id ?? "", tier: cm?.tier ?? 0, contextWindow: candidate ? inp.contextWindows[candidate] ?? 0 : 0 },
  };
}

const EFFORTS: Effort[] = ["low", "medium", "high"];
function clampEffort(e: unknown): Effort { return EFFORTS.includes(e as Effort) ? (e as Effort) : "medium"; }

export function decide(inp: GateInput, policy: Policy): Decision {
  const consts = providerConstants(policy);
  const f = inp.features;
  const considered: string[] = [];
  const base = (model: ModelKey, effort: Effort, rule: string): Decision => ({
    model, effort, policy_rule: rule, considered, floor_applied: false, floor_overrode_ceiling: false, escalate_l2: false, floor_conflict: null,
  });
  const finish = (d: Decision, blockedByCeiling = false): Decision => {
    const clamped = clampToFloors(d, f.touched_paths, policy, blockedByCeiling);
    // A floor may force a model that incompatible-history blocks (Gemini after non-Gemini tool calls).
    // The floor wins (safety over availability); the record says so.
    if (clamped.floor_applied && clamped.model !== f.current) {
      const ih = policy.no_switch.find((r) => r.id === "noswitch.incompatible_history");
      if (ih && test(ih.when, ruleVars(inp, policy, clamped.model, inp.estimates[clamped.model]), consts)) {
        return { ...clamped, floor_conflict: ih.id };
      }
    }
    return clamped;
  };

  // 1. Pinned (router off): the pinned model, floors still apply.
  const pinned = policy.no_switch.find((r) => r.id === "noswitch.pinned");
  if (inp.routerOff) return finish(base(policy.pinned_default, clampEffort(inp.advice.effort), pinned?.id ?? "noswitch.pinned"));

  // 2. Allowed models: advice naming a model outside the list is replaced by the pinned default.
  let advice = inp.advice;
  if (!policy.allowed_models.includes(advice.model)) {
    considered.push("policy.allowed_models");
    advice = { ...advice, model: f.current ?? policy.pinned_default };
  }
  const effort = clampEffort(advice.effort);

  // 2b. Provider errors (policy v0.2.0, spec/CHANGELOG): retry the model that failed a few times,
  //     then fail over to the other model; after a few good answers there, go back.
  //     A failover ignores the cost/stability rules (min_dwell, warm_cache, price check): getting an
  //     answer comes first. It still obeys small_context, incompatible_history, ceilings and floors
  //     (finish() clamps last, so a failover can never go below a floor: it retries instead).
  const peRule = (id: string) => policy.provider_errors.find((r) => r.id === id);
  const pe = inp.providerError;
  if (pe && policy.models[pe.failed] && peRule("retry.stay")) {
    const failedEffort = clampEffort(pe.failed_effort ?? f.current_effort);
    const fo = peRule("retry.failover");
    const alt = otherModel(policy, pe.failed);
    if (fo && alt && test(fo.when, ruleVars(inp, policy, alt, inp.estimates[alt]), consts)) {
      const block = availabilityBlock(inp, policy, consts, pe.failed, alt);
      if (!block) return finish(base(alt, failedEffort, "retry.failover"));
      considered.push("retry.failover");
      const d = base(pe.failed, failedEffort, block.rule);
      d.escalate_l2 = block.escalate;
      return finish(d, block.ceiling);
    }
    return finish(base(pe.failed, failedEffort, "retry.stay"));
  }
  const fov = inp.failover;
  const ret = peRule("failover.return");
  if (!pe && fov && ret && f.current === fov.to && policy.models[fov.from] && inp.features.reason !== "direct"
      && test(ret.when, ruleVars(inp, policy, fov.from, inp.estimates[fov.from]), consts)) {
    const block = availabilityBlock(inp, policy, consts, fov.to, fov.from);
    if (!block) return finish(base(fov.from, clampEffort(fov.from_effort ?? f.current_effort), "failover.return"));
    considered.push("failover.return");
    const d = base(fov.to, clampEffort(f.current_effort), block.rule);
    d.escalate_l2 = block.escalate;
    return finish(d, block.ceiling);
  }

  // First request of a session: no current model, nothing to switch from.
  if (f.current === null || !policy.models[f.current]) return finish(base(advice.model, effort, "engine.advice"));

  const cur = f.current;
  const curTier = policy.models[cur]!.tier;

  // 3. Step-up rules (quality escalation), first match wins.
  let target: ModelKey = cur;
  let rule = "stay";
  let upward = false;
  let raiseEffort = false;
  for (const r of policy.step_up) {
    if (test(r.when, ruleVars(inp, policy, null, undefined), consts)) {
      const delta = Number(String(r.to_tier ?? "+1").replace("+", "")) || 1;
      target = modelForTier(policy, curTier + delta);
      rule = r.id;
      upward = policy.models[target]!.tier > curTier;
      // Raise effort when the tier goes up, or on a failure signal at the top tier. Exploration
      // without edits (stepup.no_progress) at the top tier keeps its effort: no failures to fix.
      raiseEffort = upward || r.id !== "stepup.no_progress";
      break;
    }
  }

  // 4. Engine advice: may raise; may lower only when a step_down rule allows it.
  if (rule === "stay") {
    const advTier = policy.models[advice.model]!.tier;
    if (advTier > curTier) { target = advice.model; rule = "engine.advice"; upward = true; }
    else if (advTier < curTier) {
      const est = inp.estimates[advice.model];
      const sd = policy.step_down.find((r) =>
        test(r.when, ruleVars(inp, policy, advice.model, est), consts) &&
        (!r.requires || test(r.requires, ruleVars(inp, policy, advice.model, est), consts)));
      if (sd) { target = advice.model; rule = sd.id; }
      else { considered.push("engine.advice(lower)"); rule = "stay"; }
    } else rule = "engine.advice";
  }

  // Staying while the engine wanted another model: keep the current effort (the advised effort was
  // chosen for that other model; changing effort on the current one may also cost its cache).
  const stayEffort: Effort = raiseEffort ? "high" : advice.model === cur ? effort : clampEffort(f.current_effort);
  if (target === cur) return finish(base(cur, stayEffort, rule));

  // 5. No-switch rules. warm_cache is a cost rule: it guards moves made to save money, not step-ups.
  const est = inp.estimates[target];
  for (const r of policy.no_switch) {
    if (r.id === "noswitch.pinned") continue;
    if (r.id === "noswitch.warm_cache" && upward) continue;
    if (test(r.when, ruleVars(inp, policy, target, est), consts)) {
      considered.push(rule);
      const d = base(cur, clampEffort(f.current_effort), r.id);
      if (upward && r.id === "noswitch.incompatible_history") d.escalate_l2 = true;
      return finish(d);
    }
  }

  // 6. Ceilings stop further step-ups.
  if (upward && f.task_cost_usd >= policy.cost_ceiling_usd_per_task) {
    considered.push(rule);
    return finish(base(cur, clampEffort(f.current_effort), "ceiling.cost"), true);
  }
  if (upward && f.mean_latency_ms > policy.latency_target_ms_per_call) {
    considered.push(rule);
    return finish(base(cur, clampEffort(f.current_effort), "ceiling.latency"), true);
  }

  // 7. Price check for downward moves (the step_down `requires` already demands cold cache or
  //    break-even; this keeps a downward move that never pays from slipping through).
  if (!upward && est && est.breakeven_calls === null && (inp.cacheStay?.warm ?? false)) {
    considered.push(rule);
    return finish(base(cur, clampEffort(f.current_effort), "price.never_pays"));
  }

  // 8. Floors last.
  return finish(base(target, raiseEffort ? "high" : effort, rule));
}

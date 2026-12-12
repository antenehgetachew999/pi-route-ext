// Replay (R8): re-run a policy version over old traces, decision by decision.
// Usage: node scripts/replay.ts <policy.yaml> <trace.jsonl>... [--json]
// Each L1 `route`-mode decision is fed back to PolicyGate.decide() with its recorded features,
// engine advice, cache state and estimate. Prints what the new policy would have decided.
// Limit (disclose): this is counterfactual per decision only. A changed decision would have changed
// the rest of the conversation, which a replay cannot know; later records still reflect the old run.
import { readFileSync } from "node:fs";
import { loadPolicy } from "../src/config.ts";
import { decide } from "../src/policy/gate.ts";
import type { CacheView, Estimate, GateInput, Policy } from "../src/types.ts";

const DEFAULT_WINDOW = 1_048_576; // E3: both pool models report ~1M-token windows

function keyFor(policy: Policy, ref: { provider: string; model: string } | null): string | null {
  if (!ref) return null;
  for (const [k, m] of Object.entries(policy.models)) if (m.provider === ref.provider && m.id === ref.model) return k;
  return null;
}

export function replayRecord(rec: any, policy: Policy): { old: { model: string | null; rule: string }; new: { model: string; rule: string } } | null {
  if (rec.type !== "decision" || rec.level !== "L1" || rec.mode !== "route" || !rec.engine?.output) return null;
  const features = rec.engine.input;
  const advice = rec.engine.output;
  const cur: string | null = features.current;
  const cacheStay: CacheView | null = rec.cache?.state_stay
    ? { warm: rec.cache.state_stay === "warm", idle_s: rec.cache.idle_s, ttl_s: rec.cache.ttl_s, last_request_start: rec.cache.last_request_start, covered: rec.est?.prefix_tokens ?? 0, compaction_since: !!rec.cache.compaction_since, stale_prefix: !!rec.cache.stale_prefix }
    : null;
  const estimates: Record<string, Estimate> = {};
  const estKey = rec.switched ? keyFor(policy, rec.to) : advice.model !== cur ? advice.model : null;
  if (rec.est && estKey) estimates[estKey] = rec.est;
  const windows: Record<string, number> = {};
  for (const k of Object.keys(policy.models)) windows[k] = DEFAULT_WINDOW;
  const input: GateInput = { features, advice, cacheStay, estimates, contextWindows: windows, routerOff: rec.policy_rule === "noswitch.pinned", providerError: rec.provider_error ?? null, failover: rec.failover ?? null };
  const d = decide(input, policy);
  return { old: { model: keyFor(policy, rec.to), rule: rec.policy_rule }, new: { model: d.model, rule: d.policy_rule } };
}

function main(argv: string[]) {
  const json = argv.includes("--json");
  const [policyFile, ...files] = argv.filter((a) => a !== "--json");
  if (!policyFile || !files.length) { console.error("usage: node scripts/replay.ts <policy.yaml> <trace.jsonl>... [--json]"); process.exit(2); }
  const policy = loadPolicy(policyFile);
  let total = 0, changed = 0, oldSwitch = 0, newSwitch = 0;
  const rows: any[] = [];
  for (const f of files) {
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const rec = JSON.parse(line);
      const r = replayRecord(rec, policy);
      if (!r) continue;
      total++;
      const cur = rec.engine.input.current;
      if (cur && r.old.model !== cur) oldSwitch++;
      if (cur && r.new.model !== cur) newSwitch++;
      const diff = r.old.model !== r.new.model || r.old.rule !== r.new.rule;
      if (diff) changed++;
      rows.push({ file: f, run_id: rec.run_id, decision_id: rec.decision_id, old_policy: rec.policy_version, ...r, changed: diff });
    }
  }
  const summary = { new_policy: policy.version, decisions: total, changed, switches_old: oldSwitch, switches_new: newSwitch };
  if (json) { console.log(JSON.stringify({ summary, rows }, null, 2)); return; }
  for (const r of rows.filter((x) => x.changed)) {
    console.log(`${r.run_id} #${r.decision_id}: ${r.old.model}/${r.old.rule} (policy ${r.old_policy}) -> ${r.new.model}/${r.new.rule}`);
  }
  console.log(JSON.stringify(summary));
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));

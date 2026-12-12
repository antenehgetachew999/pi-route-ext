#!/usr/bin/env python3
"""Summarise an experiment log: per assistant message model, thinking level, tokens, cache hit share; plus setModel/compaction events.
Usage: python3 experiments/analyze.py interim/evidence/E1/log.jsonl"""
import json, sys

def load(path):
    out = []
    for line in open(path):
        line = line.strip()
        if line:
            out.append(json.loads(line))
    return out

def pick(u, *names):
    for n in names:
        if isinstance(u, dict) and n in u and u[n] is not None:
            return u[n]
    return 0

def main(path):
    ev = load(path)
    print("events:", len(ev))
    reqs = [e for e in ev if e.get("ev") == "provider_request"]
    msgs = [e for e in ev if e.get("ev") == "assistant_message"]
    print("\n# provider requests (payload model as sent):")
    for i, r in enumerate(reqs):
        print("  req %2d payload_model=%s thinking=%s reasoning=%s output_config=%s bytes=%s" % (
            i, r.get("payload_model"), r.get("thinking"), r.get("reasoning"), r.get("output_config"), r.get("payload_bytes")))
    print("\n# assistant messages (what Pi recorded and what the provider reported):")
    hdr = "  msg  provider/model                        think   input  output cacheR cacheW  hit%   cost"
    print(hdr)
    for i, m in enumerate(msgs):
        u = m.get("usage") or {}
        inp, out_, cr, cw = pick(u, "input"), pick(u, "output"), pick(u, "cacheRead"), pick(u, "cacheWrite")
        denom = inp + cr + cw
        hit = 100.0 * cr / denom if denom else 0.0
        cost = (u.get("cost") or {}).get("total") if isinstance(u, dict) else None
        print("  %3d  %-38s %-6s %6d %7d %6d %6d %5.1f  %s" % (
            i, "%s/%s" % (m.get("provider"), m.get("model")), m.get("thinkingLevel"), inp, out_, cr, cw, hit, cost))
    print("\n# other events:")
    for e in ev:
        if e.get("ev") in ("setModel_called", "model_select", "thinking_level_select", "session_before_compact", "session_compact",
                          "compact_requested", "compact_complete", "compact_error", "cache_warming_decision", "route"):
            d = {k: v for k, v in e.items() if k not in ("t", "exp")}
            print("  ", json.dumps(d)[:220])
    # simple automatic flags
    models_sent = [r.get("payload_model") for r in reqs]
    if len(set(models_sent)) > 1:
        print("\nFLAG: more than one payload model was sent:", models_sent)
    drops = [i for i in range(1, len(msgs)) if pick(msgs[i-1].get("usage"), "cacheRead") + pick(msgs[i-1].get("usage"), "cacheWrite") > 0
             and pick(msgs[i].get("usage"), "cacheRead") == 0]
    if drops:
        print("FLAG: cacheRead fell to 0 at messages", drops, "(check whether a model, effort or compaction change preceded it)")

if __name__ == "__main__":
    main(sys.argv[1])

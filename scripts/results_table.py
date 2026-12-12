"""Held-out results table, computed only from Harbor run folders (P3: every number in RESULTS.md comes from here).

Usage: python3 scripts/results_table.py runs/harbor/A/<job> runs/harbor/B/<job> [...] [--json]
For each trial folder: reward (verifier), Harbor exception, decisions, HTTP status counts, quota 429s,
key recoveries, failovers, switches, model mix, actual spend ($0), reference spend, tokens, cache hit rate,
estimated cost if pinned to strong (receipt ESTIMATE), wall time of the agent step.
"""
import glob
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime


def t(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() if s else None


def verifier_tests(d):
    """Last pytest summary line in verifier/test-stdout.txt -> {passed, failed, errors, summary}."""
    f = os.path.join(d, "verifier", "test-stdout.txt")
    if not os.path.exists(f):
        return None
    lines = [l for l in open(f, errors="replace") if re.match(r"^=+ .*\b(passed|failed|error|errors)\b.* in [0-9.]+s", l)]
    if not lines:
        return None
    line = lines[-1].strip("= \n")
    n = lambda k: int(m.group(1)) if (m := re.search(r"(\d+) " + k + r"\b", line)) else 0
    return {"passed": n("passed"), "failed": n("failed"), "errors": n("errors") or n("error"), "summary": line}


def trial_row(d):
    res = json.load(open(os.path.join(d, "result.json")))
    recs = []
    for f in glob.glob(os.path.join(d, "agent/route-ext/traces/*.jsonl")):
        recs += [json.loads(l) for l in open(f) if l.strip()]
    dec = [r for r in recs if r.get("type") == "decision"]
    receipts = [r for r in recs if r.get("type") == "receipt"]
    rc = receipts[-1] if receipts else {}
    http = Counter((r.get("result") or {}).get("http_status") for r in dec)
    quota = sum(1 for r in dec if (r.get("result") or {}).get("http_status") == 429
                and "PerDay" in ((r.get("result") or {}).get("error_message") or ""))
    rules = Counter(r.get("policy_rule") for r in dec)
    ae = res.get("agent_execution") or {}
    ex = res.get("exception_info")
    reward = ((res.get("verifier_result") or {}).get("rewards") or {}).get("reward")
    plugin = next((r for r in recs if r.get("type") == "plugin_loaded"), {})
    tests = verifier_tests(d)
    return {
        "task": res.get("task_name", os.path.basename(d)).split("/")[-1],
        "trial": os.path.basename(d.rstrip("/")),
        "reward": reward,
        "exception": (ex or {}).get("exception_type") if ex else None,
        "policy_version": plugin.get("policy_version"),
        "mode": plugin.get("mode"),
        "decisions": len(dec),
        "http": {str(k): v for k, v in sorted(http.items(), key=lambda kv: str(kv[0]))},
        "ok_calls": http.get(200, 0),
        "quota_429": quota,                          # daily quota ("exceeded your current quota", PerDay)
        "other_429": http.get(429, 0) - quota,       # "Resource has been exhausted (e.g. check quota)"
        "status_503": http.get(503, 0),
        "key_recoveries": sum(1 for r in recs if r.get("type") == "key_recovery" and r.get("continued")),
        "failovers": rules.get("retry.failover", 0),
        "switches": rc.get("switches"),
        "model_mix": rc.get("model_mix"),
        "actual_spend_usd": rc.get("actual_spend_usd"),
        "reference_spend_usd": rc.get("reference_spend_usd"),
        "est_pinned_strong_usd": rc.get("est_cost_pinned_strong_usd"),
        "tokens_in": rc.get("tokens_in"),
        "tokens_out": rc.get("tokens_out"),
        "cache_hit_rate": rc.get("cache_hit_rate"),
        "agent_wall_s": round(t(ae.get("finished_at")) - t(ae.get("started_at"))) if ae.get("started_at") and ae.get("finished_at") else None,
        "rules": dict(rules),
        "tests": tests,
    }


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    rows = []
    for job in args:
        for d in sorted(glob.glob(os.path.join(job, "*/"))):
            if os.path.exists(os.path.join(d, "result.json")):
                r = trial_row(d)
                r["job"] = job.rstrip("/")
                rows.append(r)
    if "--json" in sys.argv:
        print(json.dumps(rows, indent=1))
        return
    for r in rows:
        print(f"{r['job']:40} {r['task']:38} reward={r['reward']} exc={r['exception']} dec={r['decisions']} ok={r['ok_calls']} "
              f"q429={r['quota_429']} o429={r['other_429']} 503={r['status_503']} recov={r['key_recoveries']} failover={r['failovers']} sw={r['switches']} "
              f"ref=${r['reference_spend_usd']} pinA_est=${r['est_pinned_strong_usd']} in={r['tokens_in']} out={r['tokens_out']} "
              f"cache={r['cache_hit_rate']} wall={r['agent_wall_s']}s mix={r['model_mix']} tests={(r['tests'] or {}).get('summary')}")


if __name__ == "__main__":
    main()

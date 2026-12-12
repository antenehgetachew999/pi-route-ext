"""The brief's required RESULTS figures, per task and per config, computed only from committed run files.

Usage: python3 scripts/results_figures.py <config>=<job folder> [<config>=<job folder> ...] > runs/analysis/figures.json
       (a config may be given several times, e.g. A=runs/harbor/A/job1 A=runs/harbor/A/job2)

Figures (brief, "How you prove it"):
- tasks passed out of the held-out total (verifier reward == 1)
- cost at the prices PAID (all keys free tier: $0), split into cached input, uncached input and output;
  the same split at REFERENCE prices (policy/prices.json `reference`; cached input at the reference input price
  times the model's cache_read_multiplier), and cost per passed task, total and split the same way
- cache hit rate = cacheRead / (input + cacheRead + cacheWrite), the receipt's definition (src/ui/receipt.ts)
- median latency per LLM call = median of usage.latency_ms over calls that returned HTTP 200
- wall-clock time per task = Harbor trial finished_at - started_at (setup + agent + verifier), and agent time
- number of switches = decision records with switched == true
Trials with a Harbor exception (no reward) are skipped and listed under `skipped`.
"""
import glob
import json
import os
import statistics
import sys
from collections import defaultdict
from datetime import datetime

PRICES = json.load(open("policy/prices.json"))["models"]


def ref_prices(model_id):
    for m in PRICES.values():
        if m["id"] == model_id or model_id.endswith(m["id"]):
            r = m["reference"]
            return r["input_usd_per_mtok"], r["input_usd_per_mtok"] * m["cache_read_multiplier"], r["output_usd_per_mtok"]
    # gemini-3.8-flash (policy 0.3.0) is no longer in prices.json; its reference prices were 0.75 / 3.75, cache 0.1x
    if "gemini-3.8-flash" in model_id:
        return 0.75, 0.075, 3.75
    raise KeyError(model_id)


def ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def trial(d):
    res = json.load(open(os.path.join(d, "result.json")))
    if res.get("exception_info"):
        return None
    recs = []
    for f in glob.glob(os.path.join(d, "agent/route-ext/traces/*.jsonl")):
        recs += [json.loads(l) for l in open(f) if l.strip()]
    dec = [r for r in recs if r.get("type") == "decision"]
    tok = defaultdict(int)
    ref = {"cached_input": 0.0, "uncached_input": 0.0, "output": 0.0}
    lat = []
    for r in dec:
        u = r.get("usage") or {}
        if not u:
            continue
        model = (r.get("to") or {}).get("model", "")
        p_in, p_cache, p_out = ref_prices(model)
        cached = u.get("cacheRead") or 0
        uncached = (u.get("input") or 0) + (u.get("cacheWrite") or 0)
        out = u.get("output") or 0
        tok["cached_input"] += cached
        tok["uncached_input"] += uncached
        tok["output"] += out
        ref["cached_input"] += cached * p_cache / 1e6
        ref["uncached_input"] += uncached * p_in / 1e6
        ref["output"] += out * p_out / 1e6
        if (r.get("result") or {}).get("http_status") == 200 and u.get("latency_ms") is not None:
            lat.append(u["latency_ms"])
    all_in = tok["cached_input"] + tok["uncached_input"]
    ae = res.get("agent_execution") or {}
    return {
        "task": res["task_name"].split("/")[-1],
        "trial": os.path.basename(d.rstrip("/")),
        "passed": ((res.get("verifier_result") or {}).get("rewards") or {}).get("reward") == 1,
        "tokens": dict(tok),
        "paid_usd": {"cached_input": 0.0, "uncached_input": 0.0, "output": 0.0, "total": 0.0},
        "reference_usd": {k: round(v, 6) for k, v in ref.items()} | {"total": round(sum(ref.values()), 6)},
        "cache_hit_rate": round(tok["cached_input"] / all_in, 3) if all_in else None,
        "latencies_ms": lat,
        "median_latency_ms": statistics.median(lat) if lat else None,
        "wall_clock_s": round(ts(res["finished_at"]) - ts(res["started_at"])),
        "agent_s": round(ts(ae["finished_at"]) - ts(ae["started_at"])) if ae.get("started_at") else None,
        "switches": sum(1 for r in dec if r.get("switched")),
        "calls": len(dec),
    }


def main():
    by_cfg = defaultdict(list)
    skipped = []
    for arg in sys.argv[1:]:
        cfg, job = arg.split("=", 1)
        for d in sorted(glob.glob(os.path.join(job, "*/"))):
            if not os.path.exists(os.path.join(d, "result.json")):
                continue
            t = trial(d)
            if t is None:
                skipped.append(d)
                continue
            t["job"] = job.rstrip("/")
            by_cfg[cfg].append(t)
    out = {"per_task": {}, "per_config": {}, "skipped": skipped}
    for cfg, ts_ in by_cfg.items():
        out["per_task"][cfg] = [{k: v for k, v in t.items() if k != "latencies_ms"} for t in ts_]
        passed = sum(t["passed"] for t in ts_)
        ref = {k: round(sum(t["reference_usd"][k] for t in ts_), 4) for k in ("cached_input", "uncached_input", "output", "total")}
        tok = {k: sum(t["tokens"][k] for t in ts_) for k in ("cached_input", "uncached_input", "output")}
        lat = [x for t in ts_ for x in t["latencies_ms"]]
        out["per_config"][cfg] = {
            "tasks": len(ts_),
            "passed": passed,
            "paid_usd_total": 0.0,
            "paid_usd_per_passed_task": 0.0 if passed else None,
            "reference_usd": ref,
            "reference_usd_per_passed_task": round(ref["total"] / passed, 4) if passed else None,
            # The same split per passed task: cached input / uncached input / output (None if nothing passed).
            "paid_usd_per_passed_task_split": ({k: 0.0 for k in ("cached_input", "uncached_input", "output", "total")}
                                               if passed else None),
            "reference_usd_per_passed_task_split": ({k: round(ref[k] / passed, 4) for k in ("cached_input", "uncached_input", "output", "total")}
                                                    if passed else None),
            "tokens": tok,
            "cache_hit_rate": round(tok["cached_input"] / (tok["cached_input"] + tok["uncached_input"]), 3),
            "median_latency_ms": statistics.median(lat) if lat else None,
            "llm_calls_with_latency": len(lat),
            "median_wall_clock_s": statistics.median(t["wall_clock_s"] for t in ts_),
            "median_agent_s": statistics.median(t["agent_s"] for t in ts_),
            "switches": sum(t["switches"] for t in ts_),
        }
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()

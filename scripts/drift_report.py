"""Estimated vs reported (spec/05 drift check): for every Best decision with provider-reported usage, compare
the SwitchPricer's estimate for the model that actually ran with what the provider reported for that call.

Estimate for the call that ran (stay, or the switch target when switched):
  cached tokens: est.prefix_tokens if the cache state of that model was "warm", else 0
  cost: est.stay_cost_usd (or est.switch_cost_usd when switched)
Reported: usage.cacheRead, and the cost of the reported tokens at the catalog prices in policy/prices.json
  (cacheRead * cache_read_multiplier * input + (input + cacheWrite) * cache_write_multiplier * input + output * output_price).

Usage: python3 scripts/drift_report.py traces/*.jsonl
"""
import json
import statistics
import sys

M = json.load(open("policy/prices.json"))["models"]
BY_ID = {m["id"]: m for m in M.values()}


def reported_cost(model, u):
    m = BY_ID[model]
    p, q, r = m["base_input_usd_per_mtok"], m["output_usd_per_mtok"], m["cache_read_multiplier"]
    w = m.get("cache_write_multiplier", m.get("cache_write_multiplier_5m", 1.0))
    return ((u["cacheRead"] * r * p) + (u["input"] + u["cacheWrite"]) * w * p + u["output"] * q) / 1e6


rows = []
for f in sys.argv[1:]:
    for line in open(f):
        x = json.loads(line)
        if x.get("type") != "decision" or not x.get("usage") or not x.get("est"):
            continue
        if (x.get("result") or {}).get("http_status") != 200:
            continue
        u, e, c = x["usage"], x["est"], x.get("cache") or {}
        model = x["to"]["model"]
        state = c.get("state_switch") if x.get("switched") else c.get("state_stay")
        est_cached = e["prefix_tokens"] if state == "warm" else 0
        est_cost = e["switch_cost_usd"] if x.get("switched") else e["stay_cost_usd"]
        rows.append({"model": model, "switched": bool(x.get("switched")), "warm": state == "warm",
                     "est_cached": est_cached, "rep_cached": u["cacheRead"],
                     "est_cost": est_cost, "rep_cost": reported_cost(model, u),
                     "est_in": e["prefix_tokens"] + e["new_tokens"], "rep_in": u["input"] + u["cacheRead"] + u["cacheWrite"]})

out = {}
for model in sorted({r["model"] for r in rows}):
    rs = [r for r in rows if r["model"] == model]
    warm = [r for r in rs if r["warm"]]
    cold = [r for r in rs if not r["warm"]]
    est_c, rep_c = sum(r["est_cost"] for r in rs), sum(r["rep_cost"] for r in rs)
    out[model] = {
        "calls": len(rs),
        "warm_estimates": len(warm),
        "warm_and_provider_reported_cache_read": sum(1 for r in warm if r["rep_cached"] > 0),
        "cold_estimates": len(cold),
        "cold_but_provider_reported_cache_read": sum(1 for r in cold if r["rep_cached"] > 0),
        "cached_tokens_est_total": sum(r["est_cached"] for r in rs),
        "cached_tokens_reported_total": sum(r["rep_cached"] for r in rs),
        "input_tokens_est_total": sum(r["est_in"] for r in rs),
        "input_tokens_reported_total": sum(r["rep_in"] for r in rs),
        "cost_est_total_usd": round(est_c, 4),
        "cost_reported_total_usd": round(rep_c, 4),
        "cost_ratio_est_over_reported": round(est_c / rep_c, 3) if rep_c else None,
        "median_abs_cost_error_usd": round(statistics.median(abs(r["est_cost"] - r["rep_cost"]) for r in rs), 5),
    }
print(json.dumps(out, indent=1))

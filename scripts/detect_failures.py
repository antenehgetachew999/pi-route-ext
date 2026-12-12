"""Failure detectors from spec/06-failure-catalog.md, computed over trace files (feeds FAILURES.md and the Brier score).

Usage: python3 scripts/detect_failures.py [--config BEST] [--min-dwell 3] traces/*.jsonl > failures.json
Outcome for scenario S = 1 if its detector fires at least once on the selected runs (run_id prefix, e.g. BEST-).
Detectors read trace fields only; no judgement.
"""
import argparse
import json
import sys
from collections import defaultdict
from datetime import datetime


def ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def load(files, prefix):
    by_run = defaultdict(list)
    for f in files:
        with open(f) as fh:
            for line in fh:
                if not line.strip():
                    continue
                r = json.loads(line)
                if r.get("type") != "decision" or r.get("level") != "L1":
                    continue
                if prefix and not str(r.get("run_id", "")).upper().startswith(prefix.upper()):
                    continue
                by_run[r["run_id"]].append(r)
    for recs in by_run.values():
        recs.sort(key=lambda r: (r["ts"], r["decision_id"]))
    return by_run


SIGNALS = ("failed_commands_in_row", "failing_test_runs_after_edit", "same_region_edits_last_10", "turns_without_progress")


def tier(rec, side, tiers):
    ref = rec.get(side)
    if not ref:
        return None
    return tiers.get((ref["provider"], ref["model"]))


def detect_run(recs, tiers, min_dwell):
    hits = defaultdict(list)
    for i, r in enumerate(recs):
        c = r.get("cache") or {}
        # S1: switched while the stay cache was judged cold with idle > ttl, though the previous request started < ttl ago.
        if r.get("switched") and c.get("state_stay") == "cold" and i > 0 and c.get("idle_s") is not None and c.get("ttl_s"):
            gap = ts(r["ts"]) - ts(recs[i - 1]["ts"])
            if c["idle_s"] > c["ttl_s"] and gap < c["ttl_s"]:
                hits["S1"].append(r["decision_id"])
        # S3: switched to Gemini 3.x after non-Gemini tool calls, then the call failed with 400 (thought_signature).
        to = r.get("to") or {}
        res = r.get("result") or {}
        feats = (r.get("engine") or {}).get("input") or {}
        if (r.get("switched") and to.get("provider") == "google" and str(to.get("model", "")).startswith("gemini-3")
                and feats.get("non_google_tool_calls_in_history") and res.get("stopReason") == "error" and res.get("http_status") == 400):
            hits["S3"].append(r["decision_id"])
        # S4: a floor applied, or a step-up from engine advice with no signal raised.
        if r.get("floor_applied"):
            hits["S4"].append(r["decision_id"])
        t_from, t_to = tier(r, "from", tiers), tier(r, "to", tiers)
        if (r.get("policy_rule") == "engine.advice" and t_from is not None and t_to is not None and t_to > t_from
                and all(not feats.get(s) for s in SIGNALS)):
            hits["S4"].append(r["decision_id"])
    # S5: >= 2 direction reversals within min_dwell turns, or > 6 switches in one task.
    switches = [(r["engine"]["input"].get("turn_index", 0), tier(r, "to", tiers) - tier(r, "from", tiers))
                for r in recs if r.get("switched") and tier(r, "from", tiers) is not None and tier(r, "to", tiers) is not None]
    if len(switches) > 6:
        hits["S5"].append(f"{len(switches)} switches")
    rev = 0
    for (t0, d0), (t1, d1) in zip(switches, switches[1:]):
        if d0 * d1 < 0 and t1 - t0 < min_dwell:
            rev += 1
    if rev >= 2:
        hits["S5"].append(f"{rev} reversals within dwell")
    return hits


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--config", default="BEST", help="run_id prefix to include (BEST, A, B); empty for all")
    ap.add_argument("--min-dwell", type=int, default=3)
    ap.add_argument("--strong", default="google/gemini-4-hydrogen")
    ap.add_argument("--cheap", default="openrouter/nvidia/nemotron-3.5-lightning:free")
    a = ap.parse_args()
    tiers = {}
    for spec, t in ((a.strong, 3), (a.cheap, 1)):
        p, m = spec.split("/", 1)
        tiers[(p, m)] = t
    runs = load(a.files, a.config)
    per_run = {}
    fired = {s: 0 for s in ("S1", "S2", "S3", "S4", "S5")}
    for run_id, recs in runs.items():
        h = detect_run(recs, tiers, a.min_dwell)
        per_run[run_id] = {k: v for k, v in h.items()}
        for s in h:
            fired[s] = 1
    # S2 needs compaction records next to a switch; route-ext writes compaction records but the pool's windows make it
    # unreachable (both ~1M). Reported as 0 with that note rather than silently omitted.
    print(json.dumps({"config": a.config, "runs": len(runs), "outcome": fired, "per_run": per_run,
                      "notes": {"S2": "not detected: requires a compaction record next to a switch to a smaller window"}}, indent=2))


if __name__ == "__main__":
    sys.exit(main())

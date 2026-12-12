"""Copy Best decision records into traces/ with `outcome` filled from the Harbor verifier.

The plugin writes `outcome: {resolved, tests_passed, task_wall_s}` as null because the test result only exists
after the agent has stopped. This script joins each trial's verifier result onto every decision record of
that trial, in the copies under traces/. The originals under runs/ are not changed.

Usage: python3 scripts/attach_outcomes.py runs/harbor/BEST/<job> traces/
"""
import glob
import json
import os
import re
import sys
from datetime import datetime


def ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def main(job, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    for d in sorted(glob.glob(os.path.join(job, "*/"))):
        res = json.load(open(os.path.join(d, "result.json")))
        reward = ((res.get("verifier_result") or {}).get("rewards") or {}).get("reward")
        tests = None
        f = os.path.join(d, "verifier", "test-stdout.txt")
        if os.path.exists(f):
            lines = [l for l in open(f, errors="replace") if re.match(r"^=+ .*\b(passed|failed|error|errors)\b.* in [0-9.]+s", l)]
            if lines:
                m = re.search(r"(\d+) passed", lines[-1])
                tests = int(m.group(1)) if m else 0
        outcome = {
            "resolved": reward == 1 if reward is not None else None,
            "tests_passed": tests,
            "task_wall_s": round(ts(res["finished_at"]) - ts(res["started_at"])),
            "source": "verifier/reward.txt and verifier/test-stdout.txt of " + os.path.relpath(d) + " (attached after the run by scripts/attach_outcomes.py)",
        }
        for src in glob.glob(os.path.join(d, "agent/route-ext/traces/*.jsonl")):
            with open(src) as fin, open(os.path.join(out_dir, os.path.basename(src)), "w") as fout:
                for line in fin:
                    if not line.strip():
                        continue
                    r = json.loads(line)
                    if r.get("type") == "decision":
                        r["outcome"] = outcome
                    fout.write(json.dumps(r) + "\n")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])

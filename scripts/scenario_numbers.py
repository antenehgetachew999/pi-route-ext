"""Compute every number used in interim scenario public halves, so no figure is typed by hand.
Illustrative units: token-equivalents of the STRONG model's base input price (as in the brief's worked example).
Replace PRICE_RATIO / multipliers with your verified prices.json values before final use.
Run: python3 scripts/scenario_numbers.py"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from switch_math import ModelPrice, call_cost, steady_state

R_A, W_A, R_B, W_B, RATIO = 0.05, 1.25, 0.05, 1.25, 0.2     # brief's illustrative rates; B costs 1/5 of A
A = ModelPrice(p=1.0, q=0.0, r=R_A, w=W_A, life_s=300)
B = ModelPrice(p=RATIO, q=0.0, r=R_B, w=W_B, life_s=300)

def s1_single_call(prefix=60_000):
    stay = call_cost(A, prefix, 0, covered=prefix)
    sw = call_cost(B, prefix, 0, covered=0)
    false_cold_stay = call_cost(A, prefix, 0, covered=0)
    d = steady_state(A, prefix) - steady_state(B, prefix)
    return dict(stay=stay, switch=sw, believed_stay=false_cold_stay, believed_saving=false_cold_stay - sw,
                true_extra=sw - stay, steady_saving_per_call=d, breakeven_calls=(sw - stay) / d)

def net_extra_by_remaining(prefix=60_000, max_r=10):
    s = s1_single_call(prefix)
    return {r: s["true_extra"] - s["steady_saving_per_call"] * (r - 1) for r in range(1, max_r + 1)}

def task_cache_hit_rate(calls=30, start=10_000, growth=1_500, switch_at=None):
    """Cache hit share of input tokens across a task; the switch call on B writes the whole prefix."""
    read = written = 0
    prefix = start
    for i in range(1, calls + 1):
        new = growth if i > 1 else start
        if i == 1:
            written += start
        elif switch_at and i == switch_at:
            written += prefix + new            # B has no cache for this prefix
        else:
            read += prefix; written += new
        prefix += new if i > 1 else 0
    return read / (read + written)

if __name__ == "__main__":
    s = s1_single_call()
    print("S1 single call (60k prefix): stay=%d switch=%d (x%.1f) believed_stay=%d believed_saving=%d true_extra=%d" % (
        s["stay"], s["switch"], s["switch"] / s["stay"], s["believed_stay"], s["believed_saving"], s["true_extra"]))
    print("steady saving per later call=%d; break-even calls=%.1f" % (s["steady_saving_per_call"], s["breakeven_calls"]))
    print("Net extra cost (token-eq) by calls remaining incl. the switch call:")
    for r, v in net_extra_by_remaining().items():
        print("  remaining=%2d  net=%+7d  %s" % (r, v, "LOSS" if v > 0 else "gain"))
    print("Task cache hit rate, no switch: %.1f%%; switch at call 23: %.1f%%" % (
        100 * task_cache_hit_rate(), 100 * task_cache_hit_rate(switch_at=23)))

"""Reference implementation of spec/05-switch-cost.md. The TypeScript SwitchPricer must match these numbers.
Run: python3 scripts/switch_math.py  (self-test)"""
from dataclasses import dataclass


@dataclass
class ModelPrice:
    p: float          # base input price per token (any consistent unit)
    q: float          # output price per token
    r: float          # cache read multiplier
    w: float          # cache write multiplier (1.0 if no premium)
    life_s: float     # cache lifetime in seconds


def is_warm(t_since_request_start_s: float, life_s: float, covered: int, compaction_since: bool = False, stale_prefix: bool = False) -> bool:
    return (t_since_request_start_s < 0.9 * life_s) and covered > 0 and not compaction_since and not stale_prefix


def call_cost(m: ModelPrice, prefix: int, new: int, covered: int, out: int = 0) -> float:
    """Cost of one request on model m with `covered` prefix tokens readable from cache."""
    covered = min(covered, prefix)
    return covered * m.r * m.p + (prefix + new - covered) * m.w * m.p + out * m.q


def steady_state(m: ModelPrice, prefix: int, out: int = 0) -> float:
    return prefix * m.r * m.p + out * m.q


def breakeven_calls(a: ModelPrice, b: ModelPrice, prefix: int, new: int, covered_a: int, covered_b: int, out: int = 0):
    stay = call_cost(a, prefix, new, covered_a, out)
    sw = call_cost(b, prefix, new, covered_b, out)
    d = steady_state(a, prefix, out) - steady_state(b, prefix, out)
    if d <= 0:
        return stay, sw, None
    return stay, sw, max(0.0, (sw - stay) / d)


if __name__ == "__main__":
    A = ModelPrice(p=1.0, q=0.0, r=0.05, w=1.25, life_s=300)
    B = ModelPrice(p=0.2, q=0.0, r=0.05, w=1.25, life_s=300)
    stay, sw, k = breakeven_calls(A, B, prefix=60_000, new=0, covered_a=60_000, covered_b=0)
    assert round(stay) == 3000, stay
    assert round(sw) == 15000, sw
    assert round(k, 6) == 5.0, k
    # false-cold belief (S1): plugin thinks A is cold
    wrong_stay = call_cost(A, 60_000, 0, 0)
    assert round(wrong_stay) == 75000, wrong_stay
    print("OK: stay=%d switch=%d breakeven=%.1f calls; false-cold stay belief=%d" % (stay, sw, k, wrong_stay))

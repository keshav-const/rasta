"""Scoring / trust sanity eval (DETERMINISTIC — no DB, no LLM, free in CI).

Property checks on the REAL stage8_score.score_poi: the recommendation score must
behave sensibly as evidence changes, stay in [0,1], and rank well-corroborated
entities above thin ones. These are invariants, not hand-tuned expected numbers, so
they survive weight tweaks and only fire on a genuine regression (e.g. a sign flip,
a missing clamp, or frequency stopping mattering).

(The API-side provenance signal `computeTrust` lives in Go and has its own regression
test in rasta-api/internal/store; a Python mirror of its three invariants is included
here so the eval suite documents the whole scoring surface in one place.)
"""
from __future__ import annotations

import json
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline.stages.stage8_score import score_poi  # noqa: E402

TODAY = date(2026, 1, 1)


def _ev(n: int, *, stance="recommended", strength=0.8, days_old=120, views=10000, claims=None):
    """n identical evidence rows, for isolating one factor at a time."""
    one = {
        "stance": stance,
        "recommendation_strength": strength,
        "source_upload_date": TODAY - timedelta(days=days_old),
        "source_views_at_extraction": views,
        "claims": claims if claims is not None else [{"field": "speciality", "value": "x"}],
    }
    return [dict(one) for _ in range(n)]


def _score(ev):
    return score_poi(ev, today=TODAY).recommendation_score


def _checks():
    checks: list[tuple[str, bool]] = []

    def chk(name, cond):
        checks.append((name, bool(cond)))

    # 1. empty evidence -> 0.0
    chk("empty_evidence_zero", _score([]) == 0.0)

    # 2. always in [0,1], even at extremes
    extreme = _ev(500, strength=1.0, days_old=0, views=10**9,
                  claims=[{"field": f, "value": "v"} for f in
                          ("speciality", "tip", "warning", "best_time", "crowd_level",
                           "price_level", "average_cost", "speciality")])
    chk("clamped_upper", 0.0 <= _score(extreme) <= 1.0)
    chk("clamped_lower", 0.0 <= _score(_ev(1, stance="warned_against", strength=1.0,
                                           days_old=4000, views=0)) <= 1.0)

    # 3. frequency monotonic: more corroborating sources never lowers the score
    f1, f5, f20 = _score(_ev(1)), _score(_ev(5)), _score(_ev(20))
    chk("frequency_monotonic", f1 <= f5 <= f20)
    chk("frequency_moves_score", f20 > f1)

    # 4. corroborated (3 sources) outranks a single source, all else equal
    chk("corroborated_outranks_single", _score(_ev(3)) > _score(_ev(1)))

    # 5. recency: a fresh source outranks an old one
    chk("recency_fresh_beats_stale",
        _score(_ev(3, days_old=10)) > _score(_ev(3, days_old=2000)))

    # 6. sentiment: recommended outranks warned-against, all else equal
    chk("sentiment_reco_beats_warning",
        _score(_ev(3, stance="recommended")) > _score(_ev(3, stance="warned_against")))

    # 7. depth: more distinct claim fields raises the score
    thin = _ev(3, claims=[{"field": "speciality", "value": "a"}])
    rich = _ev(3, claims=[{"field": f, "value": "a"} for f in
                          ("speciality", "tip", "warning", "best_time", "price_level")])
    chk("depth_rewards_richer_claims", _score(rich) > _score(thin))

    # 8. malformed claims never crash (string instead of list, non-dict entries)
    try:
        score_poi([{"claims": "oops", "stance": "mentioned"},
                   {"claims": ["notadict"], "stance": "recommended"}], today=TODAY)
        chk("malformed_claims_safe", True)
    except Exception:  # noqa: BLE001
        chk("malformed_claims_safe", False)

    return checks


# --- Python mirror of the Go computeTrust invariants (store.go) ---------------
def _trust(sources: int, platforms: int) -> float:
    breadth = min(sources, 4) / 4
    diversity = min(max(platforms - 1, 0), 2) / 2
    return max(0.0, min(1.0, 0.70 * breadth + 0.30 * diversity))


def _trust_checks():
    checks = []

    def chk(name, cond):
        checks.append((name, bool(cond)))

    chk("trust_clamped", all(0.0 <= _trust(s, p) <= 1.0
                             for s in (0, 1, 4, 100) for p in (0, 1, 3, 9)))
    chk("trust_sources_monotonic", _trust(1, 1) <= _trust(2, 1) <= _trust(4, 1))
    chk("trust_platforms_help", _trust(4, 3) > _trust(4, 1))
    chk("trust_no_evidence_zero", _trust(0, 0) == 0.0)
    # diversity matters: 2 sources across 2 platforms beats 2 sources on one platform
    chk("trust_diversity_rewarded", _trust(2, 2) > _trust(2, 1))
    return checks


def run(verbose: bool = False) -> dict:
    checks = _checks() + _trust_checks()
    failed = [n for n, ok in checks if not ok]
    if verbose:
        for n, ok in checks:
            print(f"  [{'ok ' if ok else 'FAIL'}] {n}")
    return {
        "name": "scoring",
        "checks": len(checks),
        "failed": failed,
        "passed": not failed,
    }


if __name__ == "__main__":
    r = run(verbose="-v" in sys.argv or "--verbose" in sys.argv)
    print(json.dumps(r, indent=2))
    sys.exit(0 if r["passed"] else 1)

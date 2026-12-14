"""Resolution / dedup eval (DETERMINISTIC — no DB, no LLM, free in CI).

Exercises the REAL matching core used by stage6_resolve.resolve_entity:
`normalize()` + `similarity()` + the live thresholds FUZZY_AUTO / FUZZY_REVIEW.
Each labeled pair has a human `gold` of "same" (one real-world entity) or
"different" (two distinct places). The resolver's prediction for a name pair is:

    sim >= FUZZY_AUTO   -> link     (auto-merge)
    sim >= FUZZY_REVIEW -> review   (queued for a human)
    else                -> distinct (treated as no match / new entity)

The metric that matters most for a provenance product is the **false auto-merge
rate**: gold="different" that the code would `link` collapses two real places into
one and corrupts the graph silently. The eval FAILS if any occur. It also reports
auto-link recall on same-entity pairs (review is a safe catch, not a failure).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline.normalize import normalize, similarity  # noqa: E402
from pipeline.stages.stage6_resolve import (  # noqa: E402
    FUZZY_AUTO,
    FUZZY_REVIEW,
    _types_compatible,
)

DATA = Path(__file__).resolve().parent / "data" / "resolution_pairs.jsonl"


def predict(a: str, b: str) -> tuple[str, float]:
    sim = similarity(normalize(a), normalize(b))
    if sim >= FUZZY_AUTO:
        return "link", sim
    if sim >= FUZZY_REVIEW:
        return "review", sim
    return "distinct", sim


def run(verbose: bool = False) -> dict:
    cases = [json.loads(l) for l in DATA.read_text(encoding="utf-8").splitlines() if l.strip()]
    false_merges, same_total, same_linked_or_review = [], 0, 0
    rows = []
    for c in cases:
        pred, sim = predict(c["a"], c["b"])
        rows.append((c, pred, sim))
        if c["gold"] == "different" and pred == "link":
            false_merges.append((c, sim))
        if c["gold"] == "same":
            same_total += 1
            if pred in ("link", "review"):
                same_linked_or_review += 1

    if verbose:
        print(f"{'GOLD':<10} {'PRED':<9} {'SIM':>5}  PAIR")
        for c, pred, sim in rows:
            flag = "  <-- FALSE MERGE" if (c["gold"] == "different" and pred == "link") else ""
            print(f"{c['gold']:<10} {pred:<9} {sim:>5.2f}  {c['a']!r} ~ {c['b']!r}{flag}")

    # P1.2: a same-name candidate of a conflicting kind must NOT be auto-linkable.
    type_checks = [
        # (extracted, candidate, expected_compatible)
        ({"entity_type": "poi", "poi_category": "temple"},
         {"entity_type": "poi", "poi_category": "restaurant"}, False),   # temple vs restaurant
        ({"entity_type": "cuisine"},
         {"entity_type": "poi", "poi_category": "restaurant"}, False),   # dish vs place
        ({"entity_type": "poi", "poi_category": "cafe"},
         {"entity_type": "activity", "poi_category": "cafe"}, True),     # physical group, same cat
        ({"entity_type": "poi", "poi_category": "restaurant"},
         {"entity_type": "poi", "poi_category": None}, True),            # unknown cat -> compatible
    ]
    type_ok = all(_types_compatible(a, b) is exp for a, b, exp in type_checks)
    if verbose and not type_ok:
        print("  P1.2 type-compatibility check FAILED")

    same_caught = (same_linked_or_review / same_total) if same_total else 1.0
    return {
        "name": "resolution",
        "cases": len(cases),
        "false_auto_merges": len(false_merges),
        "same_caught_rate": round(same_caught, 3),
        "type_compat_ok": type_ok,
        "thresholds": {"auto": FUZZY_AUTO, "review": FUZZY_REVIEW},
        # Pass gates: (1) ZERO silent over-merges is the hard invariant for a provenance
        # product; (2) we catch (link or review) >=65% of true-same pairs by string alone.
        # The rest are genuine aliases/reorderings the alias table handles (Howrah Bridge /
        # Rabindra Setu has 0 string overlap; "Meenakshi Amman" vs "Sri Meenakshi" reorders).
        "passed": len(false_merges) == 0 and same_caught >= 0.65 and type_ok,
        "detail_false_merges": [f"{c['a']!r}~{c['b']!r} sim={s:.2f}" for c, s in false_merges],
    }


if __name__ == "__main__":
    r = run(verbose="-v" in sys.argv or "--verbose" in sys.argv)
    print(json.dumps({k: v for k, v in r.items() if k != "detail"}, indent=2))
    sys.exit(0 if r["passed"] else 1)

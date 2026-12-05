"""Travel/culture gate eval (two modes).

DETERMINISTIC (default, free, CI-safe): tests stage3_gate.decide() — the pure
threshold logic (too_short / low_travel_score / low_yield / long_needs_chunking) on
synthetic GateResults. No LLM, no network.

LLM (`--llm`): runs the REAL stage3_gate.classify() on labeled metadata cases and
reports a confusion matrix of accept/reject vs the human gold. This spends a few
cents on the gate model (gpt-4o-mini by default) and needs LLM_API_KEY set, so it is
opt-in and NOT part of the free CI run. Accuracy must be >= 0.80 to pass.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline.stages import stage3_gate  # noqa: E402
from pipeline.stages.stage3_gate import GateResult, decide  # noqa: E402

DATA = Path(__file__).resolve().parent / "data" / "gate_cases.jsonl"


def _mk(travel_score, duration):
    return GateResult(is_travel=travel_score >= 0.5, travel_score=travel_score,
                      content_type="other", estimated_entities=0)


def run_deterministic(verbose: bool = False) -> dict:
    """Threshold logic of decide() — the part that must never silently drift."""
    cases = [
        # (name, travel_score, duration, expect_accepted, expect_reason_or_flag)
        ("clear_accept", 0.90, 300, True, None),
        ("low_score_reject", 0.10, 300, False, "low_travel_score"),
        ("borderline_reject", 0.29, 300, False, "low_travel_score"),
        ("just_accept", 0.30, 300, True, None),
        ("too_short_overrides_high_score", 0.95, 8, False, "too_short"),
        ("low_yield_flag", 0.40, 300, True, "low_yield"),
        ("long_needs_chunking_flag", 0.90, 5000, True, "long_needs_chunking"),
    ]
    checks = []
    for name, ts, dur, exp_ok, exp_tag in cases:
        r = decide({"duration_seconds": dur}, _mk(ts, dur))
        ok = r.accepted == exp_ok
        if exp_tag and exp_ok:
            ok = ok and (exp_tag in r.flags)
        elif exp_tag and not exp_ok:
            ok = ok and (r.reject_reason == exp_tag)
        checks.append((name, ok))
        if verbose:
            print(f"  [{'ok ' if ok else 'FAIL'}] {name}: accepted={r.accepted} "
                  f"reason={r.reject_reason!r} flags={r.flags}")
    failed = [n for n, ok in checks if not ok]
    return {"name": "gate_decide", "checks": len(checks), "failed": failed, "passed": not failed}


def run_llm(verbose: bool = False) -> dict:
    """Real classifier on labeled cases -> confusion matrix. Costs LLM tokens."""
    cases = [json.loads(l) for l in DATA.read_text(encoding="utf-8").splitlines() if l.strip()]
    tp = tn = fp = fn = 0  # positive = "accept"
    rows = []
    for c in cases:
        r = stage3_gate.classify(c["meta"])
        pred = "accept" if r.accepted else "reject"
        gold = c["gold"]
        if gold == "accept" and pred == "accept":
            tp += 1
        elif gold == "reject" and pred == "reject":
            tn += 1
        elif gold == "reject" and pred == "accept":
            fp += 1
        else:
            fn += 1
        rows.append((c["meta"]["title"][:48], gold, pred, round(r.travel_score, 2)))
    if verbose:
        print(f"  {'GOLD':<7} {'PRED':<7} {'SCORE':>5}  TITLE")
        for title, gold, pred, sc in rows:
            mark = "" if gold == pred else "  <-- MISS"
            print(f"  {gold:<7} {pred:<7} {sc:>5}  {title}{mark}")
    n = len(cases)
    acc = (tp + tn) / n if n else 0.0
    prec = tp / (tp + fp) if (tp + fp) else 1.0
    rec = tp / (tp + fn) if (tp + fn) else 1.0
    return {
        "name": "gate_classify_llm",
        "cases": n,
        "accuracy": round(acc, 3),
        "precision_accept": round(prec, 3),
        "recall_accept": round(rec, 3),
        "confusion": {"tp": tp, "tn": tn, "fp": fp, "fn": fn},
        "passed": acc >= 0.80,
    }


def run(verbose: bool = False, llm: bool = False) -> dict:
    if llm:
        return run_llm(verbose)
    return run_deterministic(verbose)


if __name__ == "__main__":
    use_llm = "--llm" in sys.argv
    r = run(verbose="-v" in sys.argv or "--verbose" in sys.argv, llm=use_llm)
    print(json.dumps(r, indent=2))
    sys.exit(0 if r["passed"] else 1)

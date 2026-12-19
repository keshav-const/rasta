"""Run the Khoj pipeline eval suite (audit 2.4).

    python evals/run_evals.py           # free: resolution + scoring + gate thresholds
    python evals/run_evals.py -v        # per-check detail
    python evals/run_evals.py --llm     # also run the gate classifier (spends tokens)

Exit code is non-zero if any eval fails, so this doubles as a CI gate. The default
run is fully deterministic (no DB, no network) and safe to run anywhere; `--llm`
adds the real gate confusion matrix and needs LLM_API_KEY.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # repo root (pipeline/)
sys.path.insert(0, str(Path(__file__).resolve().parent))         # evals/ (sibling modules)

import eval_extraction  # noqa: E402
import eval_gate  # noqa: E402
import eval_gold  # noqa: E402
import eval_resolution  # noqa: E402
import eval_scoring  # noqa: E402


def main() -> int:
    verbose = "-v" in sys.argv or "--verbose" in sys.argv
    use_llm = "--llm" in sys.argv

    results = []
    print("== extraction hardening ==")
    results.append(eval_extraction.run(verbose=verbose))
    print("== resolution ==")
    results.append(eval_resolution.run(verbose=verbose))
    print("== scoring ==")
    results.append(eval_scoring.run(verbose=verbose))
    print("== gate (threshold logic) ==")
    results.append(eval_gate.run(verbose=verbose, llm=False))
    print("== gold corpus (integrity) ==")
    results.append(eval_gold.run(verbose=verbose))
    if use_llm:
        print("== gate (LLM classifier) ==")
        results.append(eval_gate.run(verbose=verbose, llm=True))

    print("\n== summary ==")
    all_ok = True
    for r in results:
        all_ok = all_ok and r["passed"]
        extra = ""
        if r["name"] == "resolution":
            extra = f"false_merges={r['false_auto_merges']} same_caught={r['same_caught_rate']}"
        elif r["name"] == "gold_corpus":
            extra = f"cases={r['cases']} types={len(r['types_covered'])}"
        elif r["name"] == "gate_classify_llm":
            extra = f"accuracy={r['accuracy']}"
        elif "failed" in r:
            extra = f"failed={r['failed']}"
        print(f"  {'PASS' if r['passed'] else 'FAIL'}  {r['name']:<20} {extra}")

    print("\n" + json.dumps({"passed": all_ok, "evals": [r["name"] for r in results]}))
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

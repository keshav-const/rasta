"""Gold benchmark for extraction quality (audit P1.7).

This is the labelled-corpus harness the audit asks for. It has two modes:

  * DETERMINISTIC (default, CI-safe): lint the gold corpus — every case parses, has a
    non-empty gold set with valid entity types, ids are unique, and the corpus covers a
    spread of entity types and at least one non-English (Devanagari) case. This catches a
    broken or shrinking benchmark without spending a single token.

  * SCORING (opt-in, needs an extractor): given an `extract_fn(transcript, destination)`
    that returns a list of {name, entity_type, ...}, run it over every case and report
    precision / recall / F1 against the gold labels. This is where REAL extraction-quality
    numbers come from — it is never run in default CI and fabricates nothing.

The seed corpus in data/extraction_gold.jsonl is small and hand-labelled; see evals/README
for how to grow it toward a representative 200-300-doc benchmark.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable

DATA = Path(__file__).resolve().parent / "data" / "extraction_gold.jsonl"

# Entity types the graph recognises (mirror of the pipeline's resolvable + cultural types).
VALID_TYPES = {
    "poi", "activity", "festival", "cuisine", "dish", "sport",
    "craft", "performing_art", "art_form", "cultural",
}


def load_gold(path: Path = DATA) -> list[dict[str, Any]]:
    cases: list[dict[str, Any]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line:
            cases.append(json.loads(line))
    return cases


def _norm(name: str) -> str:
    return " ".join(str(name or "").lower().split())


def score(predicted: list[dict[str, Any]], gold: list[dict[str, Any]]) -> dict[str, float]:
    """Set-based precision/recall/F1 on entity names (normalised), plus type accuracy over
    the matched entities. Name-level is the primary signal; type accuracy is secondary."""
    pred_names = {_norm(p.get("name", "")) for p in predicted if p.get("name")}
    gold_by_name = {_norm(g["name"]): g for g in gold}
    gold_names = set(gold_by_name)

    tp = pred_names & gold_names
    precision = len(tp) / len(pred_names) if pred_names else 0.0
    recall = len(tp) / len(gold_names) if gold_names else 1.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0

    # Type accuracy among matched names (only where the prediction carries a type).
    pred_by_name = {_norm(p.get("name", "")): p for p in predicted}
    type_hits = type_total = 0
    for n in tp:
        want = gold_by_name[n].get("entity_type")
        got = pred_by_name[n].get("entity_type")
        if got is not None:
            type_total += 1
            if got == want:
                type_hits += 1
    type_acc = (type_hits / type_total) if type_total else 1.0
    return {
        "precision": round(precision, 3),
        "recall": round(recall, 3),
        "f1": round(f1, 3),
        "type_accuracy": round(type_acc, 3),
    }


def lint_corpus(cases: list[dict[str, Any]]) -> dict[str, Any]:
    """Corpus integrity — the CI-safe guard against a broken/shrinking benchmark."""
    problems: list[str] = []
    ids: set[str] = set()
    types_seen: set[str] = set()
    langs_seen: set[str] = set()
    for c in cases:
        cid = c.get("id", "<no id>")
        if cid in ids:
            problems.append(f"duplicate id: {cid}")
        ids.add(cid)
        if not c.get("transcript", "").strip():
            problems.append(f"{cid}: empty transcript")
        gold = c.get("gold") or []
        if not gold:
            problems.append(f"{cid}: empty gold set")
        for g in gold:
            if not g.get("name", "").strip():
                problems.append(f"{cid}: gold entity with no name")
            et = g.get("entity_type")
            if et not in VALID_TYPES:
                problems.append(f"{cid}: invalid entity_type {et!r}")
            types_seen.add(et)
        langs_seen.add(c.get("lang", "en"))
    return {
        "problems": problems,
        "cases": len(cases),
        "types_covered": sorted(t for t in types_seen if t),
        "has_non_english": any(l != "en" for l in langs_seen),
    }


def run(verbose: bool = False, extract_fn: Callable[[str, str], list[dict[str, Any]]] | None = None) -> dict[str, Any]:
    cases = load_gold()
    lint = lint_corpus(cases)

    # Deterministic floor: corpus must be clean, cover several types, and include a
    # non-English case (so multilingual extraction is always represented).
    passed = (
        not lint["problems"]
        and lint["cases"] >= 8
        and len(lint["types_covered"]) >= 4
        and lint["has_non_english"]
    )
    if verbose:
        for p in lint["problems"]:
            print(f"  CORPUS PROBLEM: {p}")
        print(f"  corpus: {lint['cases']} cases, types={lint['types_covered']}, "
              f"non_english={lint['has_non_english']}")

    result: dict[str, Any] = {
        "name": "gold_corpus",
        "passed": passed,
        "cases": lint["cases"],
        "types_covered": lint["types_covered"],
        "problems": lint["problems"],
    }

    # Opt-in scoring: only when an extractor is supplied (LLM path). Never in default CI.
    if extract_fn is not None:
        agg = {"precision": 0.0, "recall": 0.0, "f1": 0.0, "type_accuracy": 0.0}
        for c in cases:
            predicted = extract_fn(c["transcript"], c.get("destination", ""))
            s = score(predicted, c["gold"])
            for k in agg:
                agg[k] += s[k]
            if verbose:
                print(f"  {c['id']}: {s}")
        n = len(cases) or 1
        result["metrics"] = {k: round(v / n, 3) for k, v in agg.items()}
        # With a real extractor, hold a modest quality floor; tune as the corpus grows.
        result["passed"] = result["passed"] and result["metrics"]["f1"] >= 0.6

    return result


if __name__ == "__main__":
    import sys

    r = run(verbose="-v" in sys.argv)
    print(json.dumps(r, ensure_ascii=False))
    raise SystemExit(0 if r["passed"] else 1)

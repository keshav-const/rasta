#!/usr/bin/env python3
"""Approve review-queue entities that were held ONLY for low extraction confidence.

The resolver auto-creates a new entity at extraction_confidence >= 0.70. Extractors calibrate
differently: on Wikipedia, gpt-4o-mini put 3% of entities below 0.70, while Claude subagents
(scripts/claude_extract.py), following the prompt's "named but thin = 0.5-0.69" rubric
literally, put 65% there — real temples listed in an encyclopedia article, each with a verbatim
quote. This approves such holds, and nothing else:

  - queue rows still 'pending' whose log reason is low_confidence_new (never type mismatches,
    ambiguous fuzzy matches or out-of-scope types — those still need a human)
  - from text sources matched by --model-like (default: Claude-extracted)
  - re-checked: the source text must still name the entity (grounding gate)
  - at or above --min-conf (default 0.5: "named but thin"; below that the rubric says "possibly
    garbled")

Approved rows go through the normal resolver (exact/alias/fuzzy match first, so no duplicates),
the queue row becomes 'approved' with a note, and the stale 'review' log row is removed (the
resolver writes the real one). The entity keeps its ORIGINAL extraction confidence.

    PYTHONPATH=. python scripts/approve_review.py            # dry run
    PYTHONPATH=. python scripts/approve_review.py --apply
"""
from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline import db, grounding  # noqa: E402
from pipeline.stages import stage6_resolve as s6  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--model-like", default="claude%")
    ap.add_argument("--min-conf", type=float, default=0.5)
    args = ap.parse_args()

    with db.connect() as c:
        rows = c.execute(
            """select q.id as qid, q.source_id, q.raw_extraction as entity, l.id as log_id,
                      s.transcript, s.platform, s.view_count, s.upload_date
               from resolution_review_queue q
               join sources s on s.id = q.source_id
               join lateral (
                   select id from entity_resolution_log l
                   where l.source_id = q.source_id and l.match_type = 'review'
                     and l.raw_name = left(coalesce(q.raw_extraction->>'raw_name', ''), 300)
                     and l.resolution_notes like 'low_confidence_new:%%'
                   order by l.created_at desc limit 1) l on true
               where q.status = 'pending' and s.extraction_model like %s""",
            (args.model_like,)).fetchall()

    stats, outcomes = Counter(), Counter()
    todo = []
    for r in rows:
        ent = r["entity"] or {}
        conf = float(ent.get("extraction_confidence") or 0)
        if conf < args.min_conf:
            stats["below_min_conf"] += 1
            continue
        text = r["transcript"] or ""
        if r["platform"] in grounding.TEXT_PLATFORMS and not any(
                grounding.is_grounded(n, text) for n in grounding.entity_names(ent)):
            stats["not_grounded"] += 1
            continue
        todo.append(r)
    print(f"[approve] {len(rows)} held for low confidence; eligible {len(todo)}; skipped {dict(stats)}")
    if not args.apply:
        print("[approve] dry run — re-run with --apply")
        return 0

    with db.connect() as c:
        for r in todo:
            meta = {"view_count": r["view_count"], "upload_date": r["upload_date"]}
            out = s6.resolve_entity(c, r["source_id"], r["entity"], meta, new_min_conf=args.min_conf)
            outcomes[out] += 1
            if out.startswith("review"):
                continue  # resolver queued it again for another reason; leave the original as is
            c.execute("delete from entity_resolution_log where id = %s", (r["log_id"],))
            c.execute("""update resolution_review_queue set status='approved', reviewed_at=now(),
                         reviewer_notes=%s where id=%s""",
                      (f"approve_review.py: grounded, conf>={args.min_conf}, extractor {args.model_like}", r["qid"]))
        c.commit()
    print(f"[approve] APPLIED: {dict(outcomes)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

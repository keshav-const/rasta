#!/usr/bin/env python3
"""Retroactively remove evidence that its own source text does not support.

For every evidence row whose source is a TEXT platform (pipeline.grounding.TEXT_PLATFORMS), the
link (entity <- source) is kept only if the source's stored text names the entity — by the
canonical name or by any raw name the resolver mapped from THAT source to it
(entity_resolution_log), so a later rename ("Amer" -> "Amber Fort") doesn't count against it.

Sources whose stored text is an error / soft-404 page are quarantined outright: status='failed',
all their evidence removed.

    PYTHONPATH=. python scripts/audit_grounding.py            # dry run: counts + samples
    PYTHONPATH=. python scripts/audit_grounding.py --apply    # backup -> delete -> deactivate

--apply first writes every row it will delete to scripts/batches/audits/<ts>.jsonl (restorable),
strips the dropped entities from each source's raw_extraction (so a re-resolve can't bring them
back), deactivates entities left with no evidence, then you re-run scripts/score.py.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline import db  # noqa: E402
from pipeline.grounding import TEXT_PLATFORMS, is_grounded, looks_like_error_page, norm, entity_names  # noqa: E402

AUDIT_DIR = ROOT / "scripts" / "batches" / "audits"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--samples", type=int, default=12)
    args = ap.parse_args()

    with db.connect() as c:
        rows = c.execute(
            """select e.id as evidence_id, e.entity_id, e.source_id, p.name as entity, s.platform,
                      s.url, s.title
               from entity_evidence e
               join sources s on s.id = e.source_id
               join points_of_interest p on p.id = e.entity_id
               where s.platform = any(%s) and s.status = 'resolved'""",
            (list(TEXT_PLATFORMS),),
        ).fetchall()
        src_ids = list({r["source_id"] for r in rows})
        texts = {r["id"]: r["transcript"] or "" for r in c.execute(
            "select id, transcript from sources where id = any(%s)", (src_ids,)).fetchall()}
        raw = defaultdict(set)
        for r in c.execute(
            "select source_id, canonical_entity_id, raw_name from entity_resolution_log "
            "where source_id = any(%s) and canonical_entity_id is not null", (src_ids,)).fetchall():
            raw[(r["source_id"], r["canonical_entity_id"])].add(r["raw_name"])

    error_sources = {sid for sid, t in texts.items() if looks_like_error_page(t)}
    no_text = {sid for sid, t in texts.items() if len(t) < 200}
    normed = {sid: norm(t) for sid, t in texts.items() if sid not in error_sources}

    drop, keep = [], 0
    per_platform = Counter()
    per_platform_total = Counter()
    for r in rows:
        per_platform_total[r["platform"]] += 1
        sid = r["source_id"]
        if sid in no_text:
            keep += 1  # can't judge without text: keep (never delete on missing data)
            continue
        if sid in error_sources:
            drop.append({**r, "why": "error_page"})
            per_platform[r["platform"]] += 1
            continue
        names = {r["entity"], *raw.get((sid, r["entity_id"]), set())}
        if any(is_grounded(n, normed[sid]) for n in names):
            keep += 1
        else:
            drop.append({**r, "why": "ungrounded"})
            per_platform[r["platform"]] += 1

    print(f"[audit] text-platform evidence rows: {len(rows)}  keep: {keep}  drop: {len(drop)} "
          f"({len(drop) / max(1, len(rows)):.1%})")
    for p in sorted(per_platform_total):
        print(f"   {p:11} drop {per_platform[p]:5} of {per_platform_total[p]:6} "
              f"({per_platform[p] / max(1, per_platform_total[p]):.1%})")
    print(f"[audit] error/soft-404 sources: {len(error_sources)}; sources without stored text (kept): {len(no_text)}")
    random.seed(7)
    for d in random.sample(drop, min(args.samples, len(drop))):
        print(f"   - [{d['why']}] {d['entity']!r} <- {d['platform']}: {(d['title'] or '')[:60]!r}")

    ents_hit = {d["entity_id"] for d in drop}
    with db.connect() as c:
        remaining = Counter()
        for r in c.execute("select entity_id from entity_evidence where entity_id = any(%s)", (list(ents_hit),)).fetchall():
            remaining[r["entity_id"]] += 1
    drop_count = Counter(d["entity_id"] for d in drop)
    orphaned = [eid for eid in ents_hit if remaining[eid] - drop_count[eid] <= 0]
    print(f"[audit] entities touched: {len(ents_hit)}; left with no evidence -> deactivate: {len(orphaned)}")

    if not args.apply:
        print("[audit] dry run — nothing changed. Re-run with --apply.")
        return 0

    AUDIT_DIR.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
    backup = AUDIT_DIR / f"grounding_{stamp}.jsonl"
    with db.connect() as c:
        full = c.execute("select * from entity_evidence where id = any(%s)",
                         ([d["evidence_id"] for d in drop],)).fetchall()
        with backup.open("w") as fh:
            for r in full:
                fh.write(json.dumps({k: (str(v) if not isinstance(v, (int, float, list, dict, type(None))) else v)
                                     for k, v in dict(r).items()}) + "\n")
        print(f"[audit] backed up {len(full)} evidence rows -> {backup.relative_to(ROOT)}")

        by_source = defaultdict(set)
        for d in drop:
            by_source[d["source_id"]].add(d["entity"])
        # Strip ungrounded entities from raw_extraction so a future re-resolve can't revive them.
        for sid, _ in by_source.items():
            if sid in error_sources:
                c.execute("update sources set status='failed', failure_reason=%s where id=%s",
                          ("quarantined: stored text is an error/soft-404 page (audit_grounding)", sid))
                continue
            rx = c.execute("select raw_extraction from sources where id=%s", (sid,)).fetchone()["raw_extraction"] or {}
            t = normed[sid]
            ents = rx.get("entities") or []
            kept = [e for e in ents if any(is_grounded(n, t) for n in entity_names(e))]
            if len(kept) != len(ents):
                meta = rx.get("extraction_metadata") or {}
                meta["ungrounded_dropped"] = sorted({(entity_names(e) or ["?"])[0] for e in ents if e not in kept})
                rx["entities"], rx["extraction_metadata"] = kept, meta
                c.execute("update sources set raw_extraction=%s where id=%s", (json.dumps(rx), sid))
        c.execute("delete from entity_evidence where id = any(%s)", ([d["evidence_id"] for d in drop],))
        if orphaned:
            c.execute(
                "update points_of_interest set is_active=false, attributes = coalesce(attributes,'{}'::jsonb) "
                "|| jsonb_build_object('deactivated_reason','no grounded evidence (audit_grounding)', "
                "'deactivated_at', now()::text) where id = any(%s)", (orphaned,))
        c.commit()
    print(f"[audit] APPLIED: deleted {len(drop)} evidence rows, quarantined {len(error_sources & set(by_source))} "
          f"sources, deactivated {len(orphaned)} entities. Now run scripts/score.py.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

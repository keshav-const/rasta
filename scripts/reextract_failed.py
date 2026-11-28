#!/usr/bin/env python3
"""Re-extract sources that were TRANSCRIBED/fetched but failed at the LLM extraction
step (e.g. the OpenAI key expired mid-run). The expensive work — download + whisper
transcription — is already saved in sources.transcript, so this re-runs ONLY the
Stage-5 extractor on the stored text and flips the row to status='extracted'. After
this, run resolve -> score -> geocode as usual.

Scope: podcasts skip the travel gate (trust_source=True), so every failed podcast row
is an extraction failure and is safe to retry directly. For other platforms we only
retry rows whose failure_reason is an extraction_error (never gate_reject).

Usage:  python scripts/reextract_failed.py            # dry-run (list candidates)
        python scripts/reextract_failed.py --apply     # actually re-extract
        python scripts/reextract_failed.py --apply --platform podcast
"""
import argparse
import sys

from pipeline import db
from pipeline import llm
from pipeline.stages import stage5_extract


def candidates(conn, platform):
    sql = (
        "select id, video_id, title, creator_name, upload_date, default_language, "
        "content_type, transcript, failure_reason from sources "
        "where status = 'failed' and transcript is not null and length(transcript) >= 200 "
    )
    params = []
    if platform:
        sql += "and platform = %s "
        params.append(platform)
    # Only retry extraction failures (podcasts have no gate, so their failures qualify);
    # never resurrect a gate_reject.
    sql += "and (coalesce(failure_reason,'') like 'extraction_error%%' or platform = 'podcast') "
    sql += "order by created_at"
    cur = conn.execute(sql, params)
    rows = cur.fetchall()
    return [r if isinstance(r, dict) else {
        "id": r[0], "video_id": r[1], "title": r[2], "creator_name": r[3],
        "upload_date": r[4], "default_language": r[5], "content_type": r[6],
        "transcript": r[7], "failure_reason": r[8]} for r in rows]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="write (default: dry-run)")
    ap.add_argument("--platform", default="podcast", help="platform filter (default podcast; '' = all)")
    args = ap.parse_args()
    platform = args.platform or None

    with db.connect() as conn:
        rows = candidates(conn, platform)
    print(f"{'APPLYING' if args.apply else 'DRY-RUN'}: {len(rows)} failed sources to re-extract"
          f"{' (platform='+platform+')' if platform else ''}")
    if not args.apply:
        for r in rows[:25]:
            print(f"  - {(r['title'] or '')[:60]}  [{r['content_type']}]  {len(r['transcript'])} chars")
        if len(rows) > 25:
            print(f"  ... and {len(rows)-25} more")
        return

    ok = fail = ent = clm = 0
    for i, r in enumerate(rows, 1):
        try:
            ext = stage5_extract.extract_auto(
                video_id=r["video_id"], title=r["title"], channel=r["creator_name"],
                upload_date=r["upload_date"], content_type=r["content_type"] or "podcast",
                destinations=[], language=r["default_language"] or "en",
                transcript=r["transcript"],
            )
        except llm.LLMError as e:
            fail += 1
            print(f"  [{i}/{len(rows)}] FAIL {(r['title'] or '')[:50]}: {e}")
            continue
        with db.connect() as conn:
            db.update_source_extraction(conn, r["id"], raw_extraction=ext.data,
                                        extraction_model=ext.model,
                                        extraction_confidence=ext.confidence)
        ok += 1
        ent += ext.entity_count
        clm += ext.claim_count
        print(f"  [{i}/{len(rows)}] ok  {(r['title'] or '')[:50]} -> "
              f"{ext.entity_count} entities, {ext.claim_count} claims")

    print(f"\nDONE: {ok} re-extracted ({ent} entities, {clm} claims), {fail} still failed.")
    print("Next: python scripts/resolve.py && python scripts/score.py && "
          "python scripts/hackathon_export/geocode_pois.py")
    if fail:
        sys.exit(1)


if __name__ == "__main__":
    main()

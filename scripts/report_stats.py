"""Generate STATS.md — the ONE canonical, machine-written snapshot of the graph's
headline numbers, so docs can link to it instead of hand-copying counts that drift
(audit 7.1). Run after any ingestion/consolidation:

    python scripts/report_stats.py              # writes STATS.md at the repo root
    python scripts/report_stats.py --print      # also echo the file to stdout
    python scripts/report_stats.py -o path.md   # write somewhere else

Every number here is read live from Postgres; nothing is typed by hand. The "sources"
headline counts only status='resolved' rows (the ones whose evidence is live in the
graph), matching /v1/stats — see rasta-api DECISIONS.md "ADR: /v1/stats counts only
resolved sources".
"""
from __future__ import annotations

import argparse
import datetime as _dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

from pipeline import db  # noqa: E402

BANNER = (
    "<!-- GENERATED FILE — do not edit by hand. Regenerate with "
    "`python scripts/report_stats.py` after any ingestion/consolidation. -->"
)


def _scalar(conn, sql, params=()):
    row = conn.execute(sql, params).fetchone()
    if row is None:
        return 0
    if isinstance(row, dict):
        return list(row.values())[0]
    return row[0]


def _pairs(conn, sql, params=()):
    out = []
    for row in conn.execute(sql, params).fetchall():
        vals = list(row.values()) if isinstance(row, dict) else list(row)
        out.append((vals[0], vals[1]))
    return out


def gather(conn) -> dict:
    return {
        "entities": _scalar(conn, "select count(*) from points_of_interest where is_active"),
        "destinations": _scalar(conn, "select count(*) from destinations"),
        "sources_resolved": _scalar(conn, "select count(*) from sources where status='resolved'"),
        "claims": _scalar(
            conn,
            "select coalesce(sum(jsonb_array_length(claims)),0) from entity_evidence "
            "where jsonb_typeof(claims)='array'",
        ),
        "corroborated": _scalar(
            conn, "select count(*) from points_of_interest where is_active and frequency_count>=2"
        ),
        "with_coords": _scalar(
            conn,
            "select count(*) from points_of_interest where is_active and lat is not null and lng is not null",
        ),
        "by_type": _pairs(
            conn,
            "select coalesce(entity_type,'(unknown)'), count(*) from points_of_interest "
            "where is_active group by 1 order by 2 desc",
        ),
        "by_platform": _pairs(
            conn,
            "select coalesce(platform,'(unknown)'), count(*) from sources "
            "where status='resolved' group by 1 order by 2 desc",
        ),
        "by_status": _pairs(
            conn, "select status, count(*) from sources group by 1 order by 2 desc"
        ),
    }


def _table(rows, head_a, head_b) -> str:
    out = [f"| {head_a} | {head_b} |", "|---|--:|"]
    for a, b in rows:
        out.append(f"| {a} | {b:,} |")
    return "\n".join(out)


def render(s: dict) -> str:
    today = _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%d")
    coverage = (100 * s["with_coords"] / s["entities"]) if s["entities"] else 0
    lines = [
        BANNER,
        "",
        "# Khoj — graph stats",
        "",
        f"_Snapshot generated {today} (UTC) by `scripts/report_stats.py`, read live from "
        "Postgres. This file is the single source of truth for the graph's headline numbers; "
        "other docs link here instead of restating counts (audit 7.1)._",
        "",
        "## Headline",
        "",
        "| Metric | Count |",
        "|---|--:|",
        f"| Active entities | {s['entities']:,} |",
        f"| Destinations | {s['destinations']:,} |",
        f"| Resolved sources | {s['sources_resolved']:,} |",
        f"| Sourced claims | {s['claims']:,} |",
        f"| Corroborated (2+ sources) | {s['corroborated']:,} |",
        f"| Entities with coordinates | {s['with_coords']:,} ({coverage:.0f}% of all entities) |",
        "",
        "> \"Resolved sources\" counts only sources whose extracted evidence is live in the "
        "graph. The ingestion funnel (fetched → extracted → resolved, plus failed/gated) is "
        "below; `/v1/stats` reports the resolved figure for the same reason.",
        "",
        "## Entities by type",
        "",
        _table(s["by_type"], "Type", "Count"),
        "",
        "## Resolved sources by platform",
        "",
        _table(s["by_platform"], "Platform", "Count"),
        "",
        "## Source funnel (all statuses)",
        "",
        _table(s["by_status"], "Status", "Count"),
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("-o", "--out", default=str(Path(__file__).resolve().parent.parent / "STATS.md"))
    ap.add_argument("--print", dest="echo", action="store_true", help="also print to stdout")
    args = ap.parse_args()

    with db.connect() as conn:
        s = gather(conn)
    text = render(s)
    Path(args.out).write_text(text, encoding="utf-8")
    print(f"wrote {args.out} ({s['entities']:,} entities, {s['sources_resolved']:,} resolved sources)")
    if args.echo:
        print("\n" + text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

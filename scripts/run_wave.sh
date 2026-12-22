#!/usr/bin/env bash
# One expansion WAVE, end to end: shard a category list across N parallel ingest workers,
# wait for all of them, then consolidate ONCE (resolve -> score -> geocode -> map snapshot)
# and print before/after graph stats.
#
#   bash scripts/run_wave.sh scripts/batches/expand100k/monuments.txt 4 30
#
# Why consolidate once, after every worker: resolve/score/geocode are graph-wide passes and
# must not run concurrently with each other. Ingest workers ARE safe in parallel — sources
# are upserted on their unique key, so the rare article that sits in two categories costs at
# most one duplicate extraction, never a duplicate entity.
set -uo pipefail

LIST="${1:?usage: run_wave.sh <category-listfile> [workers=4] [limit=30]}"
WORKERS="${2:-4}"
LIMIT="${3:-30}"

TS="$(cd "$(dirname "$0")/.." && pwd)"
cd "$TS"
source .venv-mac/bin/activate 2>/dev/null || true

NAME="$(basename "$LIST" .txt)"
RUN="$TS/scripts/batches/expand100k/runs/${NAME}_$(date +%Y%m%d_%H%M%S)"
mkdir -p "$RUN"

stats() {
  PYTHONPATH=. python - <<'EOF' 2>/dev/null
from pipeline import db
with db.connect() as c:
    cur = c.cursor()
    cur.execute("select count(*) n from points_of_interest where is_active")
    e = cur.fetchone()["n"]
    cur.execute("select count(*) n from sources where status='resolved'")
    s = cur.fetchone()["n"]
    print(f"entities={e} resolved_sources={s}")
EOF
}

echo "[wave:$NAME] BEFORE $(stats)" | tee "$RUN/summary.log"

# Shard non-comment lines round-robin into N files.
grep -vE '^\s*(#|$)' "$LIST" | awk -v n="$WORKERS" -v d="$RUN" '{ print > (d "/shard_" (NR % n) ".txt") }'

echo "[wave:$NAME] $(grep -cvE '^\s*(#|$)' "$LIST") categories -> $WORKERS workers, limit $LIMIT" | tee -a "$RUN/summary.log"
for shard in "$RUN"/shard_*.txt; do
  bash scripts/run_expand.sh wikipedia category "$shard" "$LIMIT" > "${shard%.txt}.log" 2>&1 &
done
wait
echo "[wave:$NAME] ingest done $(date)" | tee -a "$RUN/summary.log"

# Ingest tallies across workers.
cat "$RUN"/shard_*.log > "$RUN/ingest_all.log"
{
  echo "  articles ok:       $(grep -c '^\[wiki\] ok -' "$RUN/ingest_all.log")"
  echo "  already ingested:  $(grep -c 'already_ingested' "$RUN/ingest_all.log")"
  echo "  too short:         $(grep -c 'too short' "$RUN/ingest_all.log")"
  echo "  failures:          $(grep -cE 'FETCH FAIL|_error' "$RUN/ingest_all.log")"
  echo "  empty categories:  $(grep -cE '\] category .* -> 0 titles' "$RUN/ingest_all.log")"
} | tee -a "$RUN/summary.log"

# Consolidate once.
PYTHONPATH=. python scripts/resolve.py > "$RUN/resolve.log" 2>&1
PYTHONPATH=. python scripts/score.py > "$RUN/score.log" 2>&1
PYTHONPATH=. python scripts/hackathon_export/geocode_pois.py > "$RUN/geocode.log" 2>&1
PYTHONPATH=. python scripts/export_map_points.py > "$RUN/map.log" 2>&1
grep -E 'DONE' "$RUN/geocode.log" | tee -a "$RUN/summary.log"

echo "[wave:$NAME] AFTER  $(stats)" | tee -a "$RUN/summary.log"
echo "[wave:$NAME] complete $(date) — logs in $RUN" | tee -a "$RUN/summary.log"

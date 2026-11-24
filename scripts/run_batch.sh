#!/usr/bin/env bash
# Themed extraction batch runner.
#
# Sets the OpenAI LLM env (no daily cap, unlike the Gemini default in ts/.env) and
# dispatches a curated list file to the right ingester. All ingesters run the SAME
# gate + extractor, so places and cultural entities land in the graph consistently.
#
#   bash scripts/run_batch.sh wikipedia scripts/batches/cuisine_wikipedia.txt
#   bash scripts/run_batch.sh wikipedia scripts/batches/sports_wikipedia.txt
#   bash scripts/run_batch.sh blog      scripts/batches/cuisine_sports_blogs.txt
#   PODCAST_LIMIT=2 bash scripts/run_batch.sh podcast scripts/batches/cuisine_podcasts.txt
#
# Lines starting with # or blank are ignored. After ingesting, run the consolidation:
#   python scripts/resolve.py && python scripts/score.py && \
#     python scripts/hackathon_export/geocode_pois.py
set -uo pipefail

MODE="${1:?usage: run_batch.sh <wikipedia|blog|podcast> <listfile>}"
LIST="${2:?list file required}"
TS="$(cd "$(dirname "$0")/.." && pwd)"
HACK_ENV="/Users/admin/Downloads/qloo-hackathon/.env"
cd "$TS"
source .venv-mac/bin/activate 2>/dev/null || true

# LLM extraction via OpenAI (no daily cap); key never echoed.
export LLM_API_KEY="$(grep -E '^LLM_OPENAI_API_KEY=' "$HACK_ENV" | head -1 | cut -d= -f2-)"
export LLM_BASE_URL="https://api.openai.com/v1"
export LLM_MODEL="gpt-4o-mini"
export GATE_MODEL="gpt-4o-mini"

# Collect non-comment, non-blank lines into an array.
ITEMS=()
while IFS= read -r line; do
  [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
  ITEMS+=("$line")
done < "$LIST"

echo "[batch:$MODE] ${#ITEMS[@]} items from $LIST"
[[ ${#ITEMS[@]} -eq 0 ]] && { echo "[batch:$MODE] nothing to do"; exit 0; }

case "$MODE" in
  wikipedia)
    python scripts/ingest_wikipedia.py "${ITEMS[@]}" --site wikipedia
    ;;
  wikivoyage)
    # Wikivoyage = the reliable "blog" source (structured per-destination travel content,
    # MediaWiki API so it never throttles; records as its own 'wikivoyage' platform).
    python scripts/ingest_wikipedia.py "${ITEMS[@]}" --site wikivoyage
    ;;
  blog)
    python scripts/ingest_blog.py "${ITEMS[@]}"
    ;;
  podcast)
    for rss in "${ITEMS[@]}"; do
      echo "[batch:podcast] $rss"
      python scripts/ingest_podcast.py "$rss" --limit "${PODCAST_LIMIT:-2}"
    done
    ;;
  video)
    # YouTube videos via the full pipeline. Pace transcript pulls to avoid IP blocks;
    # stage4's HTTP timeout keeps any single fetch from hanging.
    export TRANSCRIPT_MIN_INTERVAL_SEC="${TRANSCRIPT_MIN_INTERVAL_SEC:-10}"
    export TRANSCRIPT_HTTP_TIMEOUT_SEC="${TRANSCRIPT_HTTP_TIMEOUT_SEC:-20}"
    for url in "${ITEMS[@]}"; do
      echo "[batch:video] $url"
      # No --force: run.py skips videos already processed (dedup); the blocked-video
      # drain (retry_blocked.py) uses --force when it genuinely needs to re-fetch.
      python scripts/run.py "$url" || echo "[batch:video] failed: $url"
    done
    ;;
  *)
    echo "unknown mode: $MODE (expected wikipedia|blog|podcast|video)"; exit 2
    ;;
esac
echo "[batch:$MODE] done"

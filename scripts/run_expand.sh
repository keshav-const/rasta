#!/usr/bin/env bash
# Bulk Wikipedia/Wikivoyage expansion runner for the 100k-POI push.
#
# Sets the OpenAI LLM env (gpt-4o-mini, no daily cap — same as run_batch.sh) and ingests
# EVERY category (or search query) listed in a file, up to --limit titles each. All titles
# run through the same gate-skipping extractor the blog/wiki adapters use, so places AND
# cultural entities land in the graph consistently.
#
#   bash scripts/run_expand.sh wikipedia category scripts/batches/expand100k/wave0_measure.txt 25
#   bash scripts/run_expand.sh wikivoyage search  scripts/batches/expand100k/treks_search.txt 15
#
# After a wave, consolidate:
#   python scripts/resolve.py && python scripts/score.py && \
#     python scripts/hackathon_export/geocode_pois.py
set -uo pipefail

SITE="${1:?usage: run_expand.sh <wikipedia|wikivoyage> <category|search> <listfile> [limit]}"
KIND="${2:?kind required: category|search}"
LIST="${3:?list file required}"
LIMIT="${4:-25}"

TS="$(cd "$(dirname "$0")/.." && pwd)"
HACK_ENV="/Users/admin/Downloads/qloo-hackathon/.env"
cd "$TS"
source .venv-mac/bin/activate 2>/dev/null || true

# LLM extraction via OpenAI (no daily cap); key never echoed.
export LLM_API_KEY="$(grep -E '^LLM_OPENAI_API_KEY=' "$HACK_ENV" | head -1 | cut -d= -f2-)"
export LLM_BASE_URL="https://api.openai.com/v1"
export LLM_MODEL="gpt-4o-mini"
export GATE_MODEL="gpt-4o-mini"

case "$KIND" in
  category) FLAG="--category-file" ;;
  search)   FLAG="--search-file" ;;
  *) echo "unknown kind: $KIND (category|search)"; exit 2 ;;
esac

echo "[expand] site=$SITE kind=$KIND list=$LIST limit=$LIMIT"
python scripts/ingest_wikipedia.py "$FLAG" "$LIST" --site "$SITE" --limit "$LIMIT"
echo "[expand] done"

#!/usr/bin/env bash
# Mint a Khoj API key for your OWN use (load testing, internal tools).
#
# It does NOT touch the database — per this project's convention, DB writes are run by hand
# in the Supabase SQL editor. This script only generates a random raw key, computes the
# sha256 hash the API matches on (auth.HashKey = hex(sha256(raw))), and prints the INSERT
# statement to paste into Supabase. The raw key is shown ONCE — copy it now; the DB only
# ever stores its hash.
#
# Usage:
#   scripts/mint_api_key.sh [plan] [owner_email] [name]
#   scripts/mint_api_key.sh enterprise you@example.com loadtest
#
# Plans and their limits (per-min / per-day): free 60/5k · pro 600/100k · enterprise 3000/2M.
# For a k6 latency run (load/khoj-workloads.js) use pro or enterprise so the limiter doesn't
# skew the numbers.
set -euo pipefail

PLAN="${1:-enterprise}"
OWNER="${2:-}"
NAME="${3:-loadtest}"

case "$PLAN" in
  free|pro|enterprise) ;;
  *) echo "plan must be one of: free | pro | enterprise" >&2; exit 1 ;;
esac

# Raw key: a clearly-branded, high-entropy token. The API accepts whatever string you send
# in X-API-Key, as long as its sha256 matches a non-revoked row.
RAW="khoj_$(openssl rand -hex 24)"
HASH="$(printf '%s' "$RAW" | shasum -a 256 | awk '{print $1}')"
PREFIX="${RAW:0:12}"   # display-only, e.g. in a dashboard

# owner_email is nullable; include it only if provided.
if [ -n "$OWNER" ]; then
  OWNER_SQL="'$OWNER'"
else
  OWNER_SQL="null"
fi

cat <<EOF

────────────────────────────────────────────────────────────
RAW KEY (copy now — stored only as a hash, never shown again):

  $RAW

Use it with k6 / curl:
  API_KEY=$RAW k6 run load/khoj-workloads.js
  curl -H "X-API-Key: $RAW" https://khoj-ibli.onrender.com/v1/places?city=jaipur

────────────────────────────────────────────────────────────
Run this in the Supabase SQL editor to activate the key ($PLAN):

insert into api_keys (key_hash, key_prefix, plan, owner_email, name)
values ('$HASH', '$PREFIX', '$PLAN', $OWNER_SQL, '$NAME');

To revoke it after you're done load testing:

update api_keys set revoked_at = now() where key_hash = '$HASH';
────────────────────────────────────────────────────────────

EOF

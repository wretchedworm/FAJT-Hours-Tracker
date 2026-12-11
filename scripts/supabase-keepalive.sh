#!/usr/bin/env bash
#
# Keep the FAJT Supabase project from being paused.
#
# Supabase pauses a free-plan project after a week without "sufficient user
# database activity" and says a few requests a day usually keep it active.
# This script makes that activity: it calls the app's own read function,
# fajt_load, a few times. Each call runs a real (empty) SELECT in Postgres,
# and touches no one's data, because the room ID it asks for never exists.
#
# It reads the project URL and publishable key from config.js, the same file
# the app uses, so there is one place to change them.
#
# Usage:  scripts/supabase-keepalive.sh [path/to/config.js]
# Env:    KEEPALIVE_CALLS  how many calls to make (default 3)
#         KEEPALIVE_PAUSE  seconds between calls (default 20)
#
# Exit codes: 0 all calls answered 2xx, 1 bad config, 2 project unreachable
# (usually paused), 3 project answered but not with 2xx.

set -euo pipefail

config="${1:-config.js}"
calls="${KEEPALIVE_CALLS:-3}"
pause="${KEEPALIVE_PAUSE:-20}"

# A fixed ID that is long enough to pass fajt_load's check (16+ characters)
# but can never be produced by the app, whose IDs are 64 hex characters.
room_id="keepalive-ping-not-a-real-room"

url=$(grep -oP '(?<=url: ")[^"]*' "$config" || true)
key=$(grep -oP '(?<=anonKey: ")[^"]*' "$config" || true)
if [ -z "$url" ] || [ -z "$key" ]; then
  echo "::error::Could not read Supabase url/anonKey from $config"
  exit 1
fi

host=${url#*://}
host=${host%%/*}

for i in $(seq 1 "$calls"); do
  set +e
  status=$(curl -sS -o /tmp/keepalive-body -w "%{http_code}" \
    --retry 3 --retry-delay 5 --retry-all-errors --max-time 30 \
    -X POST "$url/rest/v1/rpc/fajt_load" \
    -H "apikey: $key" \
    -H "Content-Type: application/json" \
    -d "{\"room_id\":\"$room_id\"}")
  rc=$?
  set -e

  if [ "$rc" -ne 0 ]; then
    if [ "$rc" -eq 6 ]; then
      echo "::error::$host does not resolve. The Supabase project is almost certainly paused. Restore it from the Supabase dashboard; pings cannot wake a paused project."
    else
      echo "::error::Could not reach $host (curl exit code $rc)."
    fi
    exit 2
  fi

  echo "Call $i of $calls: fajt_load answered HTTP $status"
  case "$status" in
    2??) ;;
    *)
      echo "::error::Expected a 2xx answer from fajt_load, got HTTP $status: $(head -c 300 /tmp/keepalive-body)"
      exit 3
      ;;
  esac

  if [ "$i" -lt "$calls" ]; then sleep "$pause"; fi
done

echo "Supabase project is awake."

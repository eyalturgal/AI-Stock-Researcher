#!/usr/bin/env bash
# Checks that the collector (ROADMAP 5.4) is still saving the newsroom
# history: reads the "last collected" time on the News tab's announcements
# page, and fails when it is more than COLLECTED_MAX_HOURS hours old (36 by
# default, above the longest gap GitHub has left between scheduled runs).
#
# Run it yourself:
#   bash scripts/check-collected.sh https://ai-stock-researcher-ten.vercel.app
# The live-site check runs it every time (scripts/check-live.sh), so a
# collector that has quietly stopped opens the usual issue.
#
# With no time on the page (no collector run yet, or no database), it only
# prints a note: a broken database already shows up as a failed collector
# run, which opens its own issue.
set -u

site="${1:?Give the site address, for example https://ai-stock-researcher-ten.vercel.app}"
site="${site%/}"
max_hours="${COLLECTED_MAX_HOURS:-36}"

# The private site lets this check in with the bypass secret, like check-live.sh.
auth=()
if [ -n "${VERCEL_BYPASS_SECRET:-}" ]; then
  auth=(-H "x-vercel-protection-bypass: $VERCEL_BYPASS_SECRET")
fi

page=$(curl -s -m 30 ${auth[@]+"${auth[@]}"} "$site/news/announcements")
collected=$(printf '%s' "$page" | grep -o 'data-collected-at="[^"]*"' | head -1 | sed 's/^data-collected-at="//; s/"$//')

if [ -z "$collected" ]; then
  echo "NOTE no collection time on /news/announcements (no collector run yet, or no database)"
  exit 0
fi

# The time is ISO 8601 in UTC, like 2026-12-10T13:29:56.954Z. GNU date reads
# it directly; the date on a Mac needs the format spelled out.
then_s=$(date -u -d "$collected" +%s 2>/dev/null ||
  date -u -j -f "%Y-%m-%dT%H:%M:%S" "${collected%%.*}" +%s 2>/dev/null)
if [ -z "$then_s" ]; then
  echo "FAIL the collection time on /news/announcements could not be read: $collected"
  exit 1
fi

age_hours=$(( ($(date -u +%s) - then_s) / 3600 ))
if [ "$age_hours" -gt "$max_hours" ]; then
  echo "FAIL the newsroom history was last collected $age_hours hours ago (the collector may have stopped)"
  exit 1
fi
echo "OK the newsroom history was last collected $age_hours hours ago"

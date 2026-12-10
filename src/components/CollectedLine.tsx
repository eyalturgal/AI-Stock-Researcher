"use client";
// One small line on the News tab: when the newsroom history was last
// collected. Pages are cached for up to 15 minutes, so "how long ago" is
// worked out here, in the browser, against the time the page was opened.
// On the server there is no such time, so it shows the date instead, and the
// browser swaps in "how long ago" as the page comes alive.
//
// The time itself sits in data-collected-at, where the live-site check
// (scripts/check-collected.sh) reads it.

import { useSyncExternalStore } from "react";
import { formatDate } from "@/lib/format";
import { timeAgo } from "@/lib/time-ago";

// When this page was opened in the browser (null on the server).
const openedAt = typeof window === "undefined" ? null : Date.now();
const neverChanges = () => () => {};

export function CollectedLine({ collectedAt }: { collectedAt: string }) {
  const now = useSyncExternalStore(
    neverChanges,
    () => openedAt,
    () => null,
  );
  const when =
    now === null ? `on ${formatDate(collectedAt.slice(0, 10))}` : timeAgo(new Date(collectedAt), new Date(now));

  return (
    <p data-collected-at={collectedAt} className="mt-6 text-xs text-ink-faint">
      Newsroom history last collected <time dateTime={collectedAt}>{when}</time>
    </p>
  );
}

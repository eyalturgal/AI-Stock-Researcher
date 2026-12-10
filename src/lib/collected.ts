// When the collector last saved the history (ROADMAP 5.4), for the line on
// the News tab. The live-site check reads that line, and raises the alarm
// when the collector has quietly stopped.

// Server only: this file reads the database. The line below makes the build
// fail if it is ever pulled into code that runs in the visitor's browser.
import "server-only";
import { cacheLife } from "next/cache";
import { loadLastCollected } from "@/db/store";

// The time as text (ISO 8601), or null if the collector has never finished
// a run, or there is no database.
export async function getLastCollected(): Promise<string | null> {
  "use cache";

  const last = await loadLastCollected();
  if (!last) {
    cacheLife("minutes");
    return null;
  }
  // Refreshed like the other sources: every 15 minutes.
  // stale, revalidate and expire are in seconds.
  cacheLife({ stale: 300, revalidate: 900, expire: 86_400 });
  return last.toISOString();
}

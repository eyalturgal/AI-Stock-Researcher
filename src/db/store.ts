// Reading and writing the site's stored data.
//
// Every function here treats the database as optional, the same way the site
// treats every outside source: if the database is missing or fails, the
// problem is logged, nothing is returned, and the caller falls back to the
// live source. The questions themselves live in src/db/queries.ts, which the
// collector uses too.

// Server only: this file reads private settings or the database. The line
// below makes the build fail if it is ever pulled into code that runs in
// the visitor's browser.
import "server-only";
import { db } from "@/db";
import {
  insertFilingDetails,
  lastSuccessfulRun,
  selectAnnouncements,
  selectFilingDetails,
  upsertAnnouncements,
} from "@/db/queries";
import type { FilingDetails } from "@/lib/documents";
import type { Announcement } from "@/lib/feed";

// ---------- Filing details ----------

// What was found inside a filing earlier, or null if it was never read.
export async function loadFilingDetails(accession: string): Promise<FilingDetails | null> {
  if (!db) return null;
  try {
    return await selectFilingDetails(db, accession);
  } catch (error) {
    console.error("Could not read a filing from the database:", error);
    return null;
  }
}

export async function saveFilingDetails(
  accession: string,
  cik: string,
  details: FilingDetails,
): Promise<void> {
  if (!db) return;
  try {
    await insertFilingDetails(db, accession, cik, details);
  } catch (error) {
    console.error("Could not store a filing in the database:", error);
  }
}

// ---------- Newsroom history ----------

// Add new feed items, and refresh ones seen before in case the company
// edited a title or summary.
export async function saveAnnouncements(cik: string, items: Announcement[]): Promise<void> {
  if (!db || items.length === 0) return;
  try {
    await upsertAnnouncements(db, cik, items);
  } catch (error) {
    console.error("Could not store announcements in the database:", error);
  }
}

// The latest stored items for one company, newest first. Returns null if
// the database is missing or fails.
export async function loadAnnouncements(
  cik: string,
  limit: number,
): Promise<Announcement[] | null> {
  if (!db) return null;
  try {
    return await selectAnnouncements(db, cik, limit);
  } catch (error) {
    console.error("Could not read announcements from the database:", error);
    return null;
  }
}

// ---------- The collector ----------

// When the collector last finished a successful run, or null if it never
// has, or the database is missing or fails.
export async function loadLastCollected(): Promise<Date | null> {
  if (!db) return null;
  try {
    return await lastSuccessfulRun(db);
  } catch (error) {
    console.error("Could not read the collector's runs from the database:", error);
    return null;
  }
}

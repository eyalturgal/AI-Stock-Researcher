// The database questions and changes, written so any program can use them:
// the website (through src/db/store.ts) and the collector (scripts/collect.mjs).
//
// Each one is handed the database connection instead of loading it, so this
// file needs no website setting and can be tested on its own. Each one throws
// when the database fails; the caller decides what to do about it. The
// website's store catches and logs; the collector records a failed run.

import { and, desc, eq, gte, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema.ts";
import { announcements, collectorRuns, documentTexts, filingDetails, filings } from "./schema.ts";
import type { FilingDetails } from "../lib/documents.ts";
import type { Announcement } from "../lib/feed.ts";
import type { CollectCounts, DocumentText, FilingRow } from "../collect/types.ts";

export type Database = NodePgDatabase<typeof schema>;

// ---------- Filing details (what is inside a filing, for the News tab) ----------

// What was found inside a filing earlier, or null if it was never read.
export async function selectFilingDetails(db: Database, accession: string): Promise<FilingDetails | null> {
  const rows = await db.select().from(filingDetails).where(eq(filingDetails.accession, accession)).limit(1);
  if (rows.length === 0) return null;
  return { subject: rows[0].subject, attachments: rows[0].attachments };
}

// Two readers can read the same filing at once. Keep the first copy.
export async function insertFilingDetails(
  db: Database,
  accession: string,
  cik: string,
  details: FilingDetails,
): Promise<void> {
  await db
    .insert(filingDetails)
    .values({ accession, cik, ...details })
    .onConflictDoNothing();
}

// ---------- Newsroom history ----------

// Add new feed items, and refresh ones seen before in case the company
// edited a title or summary. A feed can list the same link twice; Postgres
// refuses to change one row twice in one statement, so only the first copy
// of each link is saved.
export async function upsertAnnouncements(db: Database, cik: string, items: Announcement[]): Promise<void> {
  const seen = new Set<string>();
  const unique = items.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
  if (unique.length === 0) return;
  await db
    .insert(announcements)
    .values(
      unique.map((item) => ({
        url: item.url,
        cik,
        kind: item.kind,
        title: item.title,
        summary: item.summary,
        publishedAt: new Date(item.publishedAt),
      })),
    )
    .onConflictDoUpdate({
      target: announcements.url,
      set: {
        kind: sqlExcluded("kind"),
        title: sqlExcluded("title"),
        summary: sqlExcluded("summary"),
      },
    });
}

// The latest stored items for one company, newest first.
export async function selectAnnouncements(db: Database, cik: string, limit: number): Promise<Announcement[]> {
  const rows = await db
    .select()
    .from(announcements)
    .where(eq(announcements.cik, cik))
    .orderBy(desc(announcements.publishedAt))
    .limit(limit);
  return rows.map((row) => ({
    id: row.url,
    kind: row.kind as Announcement["kind"],
    title: row.title,
    url: row.url,
    publishedAt: row.publishedAt.toISOString(),
    publishedOn: row.publishedAt.toISOString().slice(0, 10),
    summary: row.summary,
  }));
}

// ---------- Filings the collector keeps ----------

// The numbers of every filing already saved for one company.
export async function knownAccessions(db: Database, cik: string): Promise<Set<string>> {
  const rows = await db.select({ accession: filings.accession }).from(filings).where(eq(filings.cik, cik));
  return new Set(rows.map((row) => row.accession));
}

// Save filings not seen before. A filing already saved is left alone.
// Returns how many were new.
export async function insertFilings(db: Database, rows: FilingRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const inserted = await db
    .insert(filings)
    .values(rows)
    .onConflictDoNothing()
    .returning({ accession: filings.accession });
  return inserted.length;
}

// One company's filings since a date whose document texts have not been
// saved yet, leaving out the given forms, newest first.
export async function filingsAwaitingText(
  db: Database,
  cik: string,
  since: string,
  skipForms: ReadonlySet<string>,
): Promise<FilingRow[]> {
  const conditions = [eq(filings.cik, cik), gte(filings.filedOn, since), isNull(filings.textReadAt)];
  if (skipForms.size > 0) conditions.push(notInArray(filings.form, [...skipForms]));
  return db
    .select({
      accession: filings.accession,
      cik: filings.cik,
      form: filings.form,
      title: filings.title,
      filedOn: filings.filedOn,
      url: filings.url,
      primaryDocument: filings.primaryDocument,
    })
    .from(filings)
    .where(and(...conditions))
    .orderBy(desc(filings.filedOn));
}

// Save a filing's document texts and mark the filing as read, both or
// neither (one "transaction"). Texts saved earlier are kept.
export async function saveDocumentTexts(db: Database, accession: string, docs: DocumentText[]): Promise<void> {
  await db.transaction(async (tx) => {
    if (docs.length > 0) {
      await tx
        .insert(documentTexts)
        .values(docs.map((doc) => ({ ...doc, accession })))
        .onConflictDoNothing();
    }
    await tx.update(filings).set({ textReadAt: new Date() }).where(eq(filings.accession, accession));
  });
}

// ---------- Collector runs ----------

// Record that a run started. Returns its number.
export async function startRun(db: Database, startedAt: Date): Promise<number> {
  const [row] = await db.insert(collectorRuns).values({ startedAt }).returning({ id: collectorRuns.id });
  return row.id;
}

// Record how a run ended.
export async function finishRun(
  db: Database,
  id: number,
  outcome: { finishedAt: Date; ok: boolean; counts: CollectCounts; error: string | null },
): Promise<void> {
  await db.update(collectorRuns).set(outcome).where(eq(collectorRuns.id, id));
}

// When the latest successful run finished. Failed runs and runs that never
// finished (stopped by the time limit) do not count.
export async function lastSuccessfulRun(db: Database): Promise<Date | null> {
  const [row] = await db
    .select({ finishedAt: collectorRuns.finishedAt })
    .from(collectorRuns)
    .where(and(eq(collectorRuns.ok, true), isNotNull(collectorRuns.finishedAt)))
    .orderBy(desc(collectorRuns.finishedAt))
    .limit(1);
  return row?.finishedAt ?? null;
}

// In an "insert, or update if it already exists" statement, Postgres calls
// the row that was about to be inserted "excluded". This picks one of its
// columns.
function sqlExcluded(column: string) {
  return sql.raw(`excluded.${column}`);
}

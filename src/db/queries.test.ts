// Tests for the database queries. Run with `npm test`.
//
// These need a real Postgres, so they only run when TEST_DATABASE_URL is set,
// and are skipped otherwise. They never run against the live database by
// accident: in Claude's workspace, run them with the practice database:
//   TEST_DATABASE_URL="$DATABASE_URL" npm test
//
// Every row they write belongs to a made-up company (CIK 9999999999) or to
// a run dated in 2099, and is deleted again.

import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, inArray } from "drizzle-orm";
import { Pool } from "pg";
import * as schema from "./schema.ts";
import {
  filingsAwaitingText,
  finishRun,
  insertFilings,
  knownAccessions,
  lastSuccessfulRun,
  saveDocumentTexts,
  selectAnnouncements,
  startRun,
  upsertAnnouncements,
} from "./queries.ts";
import type { CollectCounts, DocumentText, FilingRow } from "../collect/types.ts";

const url = process.env.TEST_DATABASE_URL;
const skip = !url && "set TEST_DATABASE_URL to the practice database";
const pool = url ? new Pool({ connectionString: url, max: 2 }) : null;
const db = pool ? drizzle({ client: pool, schema }) : null;

const CIK = "9999999999";
const runIds: number[] = [];

const filing = (n: number, form: string, filedOn: string): FilingRow => ({
  accession: `${CIK}-26-00000${n}`,
  cik: CIK,
  form,
  title: `Test filing ${n}`,
  filedOn,
  url: `https://www.sec.gov/Archives/edgar/data/${CIK}/test${n}.htm`,
  primaryDocument: `test${n}.htm`,
});

const NO_COUNTS: CollectCounts = {
  companyFilings: 0,
  documents: 0,
  peerFilings: 0,
  peerDetails: 0,
  announcements: 0,
  failures: 0,
};

async function clean() {
  if (!db) return;
  const ours = await db.select({ accession: schema.filings.accession }).from(schema.filings).where(eq(schema.filings.cik, CIK));
  if (ours.length > 0) {
    await db.delete(schema.documentTexts).where(inArray(schema.documentTexts.accession, ours.map((r) => r.accession)));
  }
  await db.delete(schema.filings).where(eq(schema.filings.cik, CIK));
  await db.delete(schema.announcements).where(eq(schema.announcements.cik, CIK));
  if (runIds.length > 0) await db.delete(schema.collectorRuns).where(inArray(schema.collectorRuns.id, runIds));
}

beforeEach(clean);
after(async () => {
  await clean();
  await pool?.end();
});

test("insertFilings saves each filing once and says how many were new", { skip }, async () => {
  const a = filing(1, "8-K", "2026-12-01");
  const b = filing(2, "10-Q", "2026-11-20");
  assert.equal(await insertFilings(db!, [a, b]), 2);
  assert.equal(await insertFilings(db!, [a, b, filing(3, "8-K", "2026-12-02")]), 1);
  assert.equal((await knownAccessions(db!, CIK)).size, 3);
});

test(
  "filingsAwaitingText lists unread filings in the window, newest first, without the skipped forms",
  { skip },
  async () => {
    await insertFilings(db!, [
      filing(1, "8-K", "2026-12-01"),
      filing(2, "10-Q", "2026-11-20"),
      filing(3, "4", "2026-11-25"),
      filing(4, "8-K", "2025-01-01"),
    ]);
    const waiting = await filingsAwaitingText(db!, CIK, "2026-11-01", new Set(["4"]));
    assert.deepEqual(
      waiting.map((f) => f.accession),
      [filing(1, "8-K", "").accession, filing(2, "10-Q", "").accession],
    );
    assert.equal(waiting[0].filedOn, "2026-12-01");
  },
);

test("saveDocumentTexts stores the texts and marks the filing read", { skip }, async () => {
  const f = filing(1, "8-K", "2026-12-01");
  await insertFilings(db!, [f]);
  const docs: DocumentText[] = [
    { url: f.url, title: f.title, kind: "primary", text: "The main document.", truncated: false },
    { url: `${f.url}.ex99`, title: "Press release", kind: "exhibit", text: "Revenue rose.", truncated: false },
  ];
  await saveDocumentTexts(db!, f.accession, docs);
  assert.deepEqual(await filingsAwaitingText(db!, CIK, "2026-01-01", new Set()), []);
  await saveDocumentTexts(db!, f.accession, docs);
  const stored = await db!.select().from(schema.documentTexts).where(eq(schema.documentTexts.accession, f.accession));
  assert.equal(stored.length, 2);
});

test("lastSuccessfulRun ignores failed and unfinished runs", { skip }, async () => {
  const t1 = new Date("2099-01-01T10:00:00Z");
  const ok = await startRun(db!, new Date("2099-01-01T09:59:00Z"));
  runIds.push(ok);
  await finishRun(db!, ok, { finishedAt: t1, ok: true, counts: NO_COUNTS, error: null });
  const failed = await startRun(db!, new Date("2099-01-02T09:59:00Z"));
  runIds.push(failed);
  await finishRun(db!, failed, {
    finishedAt: new Date("2099-01-02T10:00:00Z"),
    ok: false,
    counts: { ...NO_COUNTS, failures: 1 },
    error: "The SEC answered with status 503",
  });
  runIds.push(await startRun(db!, new Date("2099-01-03T09:59:00Z")));
  assert.deepEqual(await lastSuccessfulRun(db!), t1);
});

test("upsertAnnouncements updates a changed title", { skip }, async () => {
  const item = {
    id: "https://example.com/test-announcement",
    kind: "Announcement" as const,
    title: "First title",
    url: "https://example.com/test-announcement",
    publishedAt: "2026-12-01T12:00:00.000Z",
    publishedOn: "2026-12-01",
    summary: "A summary.",
  };
  await upsertAnnouncements(db!, CIK, [item]);
  await upsertAnnouncements(db!, CIK, [{ ...item, title: "Changed title" }]);
  const stored = await selectAnnouncements(db!, CIK, 10);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].title, "Changed title");
});

test("upsertAnnouncements keeps one row when the feed lists a link twice", { skip }, async () => {
  const item = {
    id: "https://example.com/test-twice",
    kind: "Blog post" as const,
    title: "Listed twice",
    url: "https://example.com/test-twice",
    publishedAt: "2026-12-02T12:00:00.000Z",
    publishedOn: "2026-12-02",
    summary: "The same post in two places.",
  };
  await upsertAnnouncements(db!, CIK, [item, { ...item }]);
  const stored = await selectAnnouncements(db!, CIK, 10);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].title, "Listed twice");
});

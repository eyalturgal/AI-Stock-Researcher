// Tests for one collection. Run with `npm test`.
//
// The database is played by an in-memory store and the SEC and the newsroom
// by a stand-in fetcher answering from made-up pages, so these run anywhere,
// with no network. Companies and filing numbers are made up.

import { test } from "node:test";
import assert from "node:assert/strict";
import { collect, type CollectConfig, type CollectStore } from "./collect.ts";
import type { Fetcher } from "./fetcher.ts";
import type { DocumentText, FilingRow } from "./types.ts";
import type { FilingDetails } from "../lib/documents.ts";
import type { Announcement } from "../lib/feed.ts";

const NOW = new Date("2026-12-10T12:00:00Z");
const COMPANY = "9999999999";
const PEER = "9999999998";
const FEED = "https://news.example.com/releases.xml";
const CONFIG: CollectConfig = { company: { cik: COMPANY, feedUrl: FEED }, peers: [{ cik: PEER, name: "Peer A" }] };

const folder = (cik: string, accession: string) =>
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll("-", "")}`;

// The SEC's list of a company's filings: one entry per filing, in columns.
function submissions(rows: { accession: string; form: string; filed: string; items?: string; doc: string }[]) {
  return {
    filings: {
      recent: {
        accessionNumber: rows.map((r) => r.accession),
        filingDate: rows.map((r) => r.filed),
        reportDate: rows.map((r) => r.filed),
        form: rows.map((r) => r.form),
        items: rows.map((r) => r.items ?? ""),
        primaryDocument: rows.map((r) => r.doc),
      },
    },
  };
}

const indexPage = (files: string[]) =>
  `<table class="tableFile" summary="Document Format Files">${files
    .map((f, i) => `<tr><td>${i + 1}</td><td>Exhibit</td><td>${f}</td><td>EX-99.${i + 1}</td><td>1</td></tr>`)
    .join("")}</table>`;

const C8K = "9999999999-26-000010";
const C10Q = "9999999999-26-000011";
const CFORM4 = "9999999999-26-000012";
const COLD = "9999999999-25-000001";
const P8K = "9999999998-26-000001";
const P6K = "9999999998-26-000002";
const POLD = "9999999998-26-000003";

const feedXml = `<rss><channel>${[1, 2, 3]
  .map(
    (n) =>
      `<item><title>Acme announcement number ${n}</title><link>https://news.example.com/${n}</link><pubDate>Mon, 0${n} Dec 2026 12:00:00 GMT</pubDate><description>Summary ${n}.</description></item>`,
  )
  .join("")}</channel></rss>`;

function pages(): Record<string, unknown> {
  return {
    [`https://data.sec.gov/submissions/CIK${COMPANY}.json`]: submissions([
      { accession: C8K, form: "8-K", filed: "2026-11-19", items: "2.02,9.01", doc: "8k.htm" },
      { accession: C10Q, form: "10-Q", filed: "2026-11-19", doc: "10q.htm" },
      { accession: CFORM4, form: "4", filed: "2026-11-25", doc: "form4.xml" },
      { accession: COLD, form: "8-K", filed: "2025-06-01", items: "8.01", doc: "old.htm" },
    ]),
    [`${folder(COMPANY, C8K)}/${C8K}-index.htm`]: indexPage(["pr.htm"]),
    [`${folder(COMPANY, C8K)}/8k.htm`]: "<p>Item 2.02 Results of Operations and Financial Condition.</p>",
    [`${folder(COMPANY, C8K)}/pr.htm`]: "<p>Exhibit 99.1</p><p>Acme Reports Record Revenue for the Third Quarter</p>",
    [`${folder(COMPANY, C10Q)}/${C10Q}-index.htm`]: indexPage([]),
    [`${folder(COMPANY, C10Q)}/10q.htm`]: "<p>Quarterly report for the period ended October 26, 2026.</p>",
    [`https://data.sec.gov/submissions/CIK${PEER}.json`]: submissions([
      { accession: P8K, form: "8-K", filed: "2026-11-01", items: "2.02", doc: "8k.htm" },
      { accession: P6K, form: "6-K", filed: "2026-10-15", doc: "6k.htm" },
      { accession: POLD, form: "6-K", filed: "2026-01-01", doc: "old6k.htm" },
    ]),
    [`${folder(PEER, P8K)}/${P8K}-index.htm`]: indexPage(["ppr.htm"]),
    [`${folder(PEER, P8K)}/ppr.htm`]: "<p>Exhibit 99.1</p><p>Peer A Reports Results for the Quarter</p>",
    [`${folder(PEER, P6K)}/${P6K}-index.htm`]: indexPage([]),
    [`${folder(PEER, P6K)}/6k.htm`]:
      "<p>FORM 6-K</p><p>By: /s/ Jane Doe</p><p>Jane Doe</p><p>Chief Financial Officer</p><p>Peer A Opens a New Factory in Arizona</p>",
    [FEED]: feedXml,
  };
}

// A stand-in for the SEC and the newsroom. failing: addresses that fail.
function fakeFetcher(site: Record<string, unknown>, failing: Set<string> = new Set()) {
  const textAsked: string[] = [];
  const answer = (url: string) => {
    if (failing.has(url)) throw new Error(`The SEC answered with status 503 for ${url}`);
    if (!(url in site)) throw new Error(`The SEC answered with status 404 for ${url}`);
    return site[url];
  };
  const fetcher: Fetcher = {
    json: async <T>(url: string) => answer(url) as T,
    text: async (url: string) => {
      textAsked.push(url);
      return answer(url) as string;
    },
    feed: async (url: string) => answer(url) as string,
  };
  return { fetcher, textAsked };
}

// A stand-in for the database.
function memoryStore() {
  const filings = new Map<string, FilingRow & { textRead: boolean }>();
  const texts = new Map<string, DocumentText>();
  const details = new Map<string, FilingDetails>();
  const announcements = new Map<string, Announcement>();
  const store: CollectStore = {
    knownAccessions: async (cik) => new Set([...filings.values()].filter((f) => f.cik === cik).map((f) => f.accession)),
    insertFilings: async (rows) => {
      let added = 0;
      for (const row of rows) {
        if (filings.has(row.accession)) continue;
        filings.set(row.accession, { ...row, textRead: false });
        added++;
      }
      return added;
    },
    filingsAwaitingText: async (cik, since, skip) =>
      [...filings.values()]
        .filter((f) => f.cik === cik && f.filedOn >= since && !f.textRead && !skip.has(f.form))
        .sort((a, b) => b.filedOn.localeCompare(a.filedOn))
        .map((f) => ({
          accession: f.accession,
          cik: f.cik,
          form: f.form,
          title: f.title,
          filedOn: f.filedOn,
          url: f.url,
          primaryDocument: f.primaryDocument,
        })),
    saveDocumentTexts: async (accession, docs) => {
      for (const doc of docs) if (!texts.has(doc.url)) texts.set(doc.url, doc);
      filings.get(accession)!.textRead = true;
    },
    hasFilingDetails: async (accession) => details.has(accession),
    insertFilingDetails: async (accession, _cik, d) => {
      if (!details.has(accession)) details.set(accession, d);
    },
    upsertAnnouncements: async (_cik, items) => {
      for (const item of items) announcements.set(item.url, item);
    },
  };
  return { store, filings, texts, details, announcements };
}

test("a first run saves the year's company filings, the peers' recent news filings and the feed", async () => {
  const { fetcher } = fakeFetcher(pages());
  const db = memoryStore();
  const { counts, errors } = await collect({ fetcher, store: db.store, now: NOW }, CONFIG);
  assert.deepEqual(errors, []);
  assert.deepEqual(counts, {
    companyFilings: 3,
    documents: 3,
    peerFilings: 2,
    peerDetails: 2,
    announcements: 3,
    failures: 0,
  });
  assert.equal(db.filings.has(COLD), false);
  assert.equal(db.filings.has(POLD), false);
  assert.equal(db.filings.get(C8K)!.url, `${folder(COMPANY, C8K)}/8k.htm`);
  assert.equal(db.filings.get(CFORM4)!.title, "4");
});

test("a second run with nothing new saves nothing and reads no document again", async () => {
  const site = pages();
  const db = memoryStore();
  await collect({ fetcher: fakeFetcher(site).fetcher, store: db.store, now: NOW }, CONFIG);
  const second = fakeFetcher(site);
  const { counts } = await collect({ fetcher: second.fetcher, store: db.store, now: NOW }, CONFIG);
  assert.deepEqual(counts, {
    companyFilings: 0,
    documents: 0,
    peerFilings: 0,
    peerDetails: 0,
    announcements: 3,
    failures: 0,
  });
  assert.deepEqual(second.textAsked, []);
});

test("insider forms are saved without reading their documents", async () => {
  const { fetcher, textAsked } = fakeFetcher(pages());
  const db = memoryStore();
  await collect({ fetcher, store: db.store, now: NOW }, CONFIG);
  assert.equal(db.filings.has(CFORM4), true);
  assert.ok(!textAsked.some((url) => url.includes(CFORM4.replaceAll("-", ""))));
});

test("a peer's foreign report keeps its subject", async () => {
  const db = memoryStore();
  await collect({ fetcher: fakeFetcher(pages()).fetcher, store: db.store, now: NOW }, CONFIG);
  assert.equal(db.details.get(P6K)!.subject, "Peer A Opens a New Factory in Arizona");
  assert.equal(db.details.get(P8K)!.attachments[0].title, "Peer A Reports Results for the Quarter");
});

test("one failing source does not stop the others", async () => {
  const { fetcher } = fakeFetcher(pages(), new Set([`https://data.sec.gov/submissions/CIK${PEER}.json`]));
  const db = memoryStore();
  const { counts, errors } = await collect({ fetcher, store: db.store, now: NOW }, CONFIG);
  assert.equal(counts.companyFilings, 3);
  assert.equal(counts.announcements, 3);
  assert.equal(counts.peerFilings, 0);
  assert.equal(counts.failures, 1);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes(PEER));
});

test("a filing whose text could not be read is read on the next run", async () => {
  const site = pages();
  const db = memoryStore();
  const broken = new Set([`${folder(COMPANY, C10Q)}/10q.htm`]);
  const first = await collect({ fetcher: fakeFetcher(site, broken).fetcher, store: db.store, now: NOW }, CONFIG);
  assert.equal(first.counts.documents, 2);
  assert.equal(first.counts.failures, 1);
  const second = await collect({ fetcher: fakeFetcher(site).fetcher, store: db.store, now: NOW }, CONFIG);
  assert.equal(second.counts.documents, 1);
  assert.equal(second.counts.failures, 0);
});

test("a feed with no items is a failure", async () => {
  const site = { ...pages(), [FEED]: "<html><body>Service unavailable</body></html>" };
  const db = memoryStore();
  const { counts, errors } = await collect({ fetcher: fakeFetcher(site).fetcher, store: db.store, now: NOW }, CONFIG);
  assert.equal(counts.announcements, 0);
  assert.equal(counts.failures, 1);
  assert.ok(errors.includes("The newsroom feed had no items"));
});

test("a database error is reported briefly, without the data it was saving", async () => {
  const db = memoryStore();
  const text = "Acme Reports Record Revenue for the Third Quarter";
  db.store.saveDocumentTexts = async (_accession, docs) => {
    const values = docs.map((d) => d.text).join(" ");
    throw Object.assign(new Error(`Failed query: insert into "document_texts"\nparams: ${values}`), {
      cause: Object.assign(new Error("could not extend file"), { code: "53100" }),
    });
  };
  const { errors } = await collect({ fetcher: fakeFetcher(pages()).fetcher, store: db.store, now: NOW }, CONFIG);
  assert.ok(errors.length > 0);
  for (const message of errors) {
    assert.ok(!message.includes(text), `document text in: ${message.slice(0, 80)}`);
    assert.ok(message.length <= 400);
  }
  assert.ok(errors.some((m) => m.includes("The database refused a change (53100)")));
});

test("a peer filing whose details could not be read is read on the next run", async () => {
  const site = pages();
  const db = memoryStore();
  const broken = new Set([`${folder(PEER, P8K)}/${P8K}-index.htm`]);
  const first = await collect({ fetcher: fakeFetcher(site, broken).fetcher, store: db.store, now: NOW }, CONFIG);
  assert.equal(first.counts.peerDetails, 1);
  assert.equal(first.counts.failures, 1);
  const second = await collect({ fetcher: fakeFetcher(site).fetcher, store: db.store, now: NOW }, CONFIG);
  assert.equal(second.counts.peerDetails, 1);
  assert.equal(second.counts.failures, 0);
  assert.equal(db.details.get(P8K)!.attachments[0].title, "Peer A Reports Results for the Quarter");
});

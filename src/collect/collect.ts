// One collection: save what is new at the SEC and in the newsroom feed.
// See docs/superpowers/specs/2026-12-10-collector-design.md.
//
// Each run asks "what is there that is not in my tables yet?" and saves just
// that, so a run that comes late, or after a missed one, simply finds more
// to save, and nothing is saved twice. Each part runs on its own: one source
// failing does not stop the others, and every failure is reported.
//
// It is handed a fetcher and a store instead of loading the website's own,
// so GitHub (scripts/collect.mjs), the website (from 5.5) and the tests can
// all run it.

import { buildFilings, filingFolder, type SecSubmissions } from "../lib/filings.ts";
import { readFilingDetails } from "../lib/filing-details.ts";
import { parseNewsroomFeed, type Announcement } from "../lib/feed.ts";
import type { FilingDetails } from "../lib/documents.ts";
import { plainError } from "./errors.ts";
import type { Fetcher } from "./fetcher.ts";
import { INSIDER_FORMS, readFilingTexts } from "./texts.ts";
import type { CollectCounts, DocumentText, FilingRow } from "./types.ts";

// How far back a first run goes: a year for the tracked company (its last
// four quarterly reports), 90 days for the peers.
export const COMPANY_DAYS = 365;
export const PEER_DAYS = 90;

export type CollectStore = {
  knownAccessions(cik: string): Promise<Set<string>>;
  insertFilings(rows: FilingRow[]): Promise<number>;
  filingsAwaitingText(cik: string, since: string, skipForms: ReadonlySet<string>): Promise<FilingRow[]>;
  saveDocumentTexts(accession: string, docs: DocumentText[]): Promise<void>;
  hasFilingDetails(accession: string): Promise<boolean>;
  insertFilingDetails(accession: string, cik: string, details: FilingDetails): Promise<void>;
  upsertAnnouncements(cik: string, items: Announcement[]): Promise<void>;
};

export type CollectConfig = {
  company: { cik: string; feedUrl: string };
  peers: readonly { cik: string; name: string }[];
};

const submissionsUrl = (cik: string) => `https://data.sec.gov/submissions/CIK${cik}.json`;

// The date some days before now, as YYYY-MM-DD in UTC.
function daysBefore(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

// Messages go to public logs: plainError keeps them short and free of data.
const messageOf = plainError;

export async function collect(
  deps: { fetcher: Fetcher; store: CollectStore; now: Date },
  config: CollectConfig,
): Promise<{ counts: CollectCounts; errors: string[] }> {
  const { fetcher, store, now } = deps;
  const readText = (url: string, maxBytes: number) => fetcher.text(url, maxBytes);
  const counts: CollectCounts = {
    companyFilings: 0,
    documents: 0,
    peerFilings: 0,
    peerDetails: 0,
    announcements: 0,
    failures: 0,
  };
  const errors: string[] = [];
  const fail = (message: string) => {
    errors.push(message);
    counts.failures++;
  };

  // 1. The tracked company: every filing of the last year, then the text of
  // the documents of each one not read yet (insider trades excepted).
  const { cik } = config.company;
  const companySince = daysBefore(now, COMPANY_DAYS);
  try {
    const data = await fetcher.json<SecSubmissions>(submissionsUrl(cik));
    const recent = data.filings.recent;
    // The titles the News tab uses, for the forms it knows.
    const titles = new Map(buildFilings(data, cik, recent.form.length).map((f) => [f.id, f.title]));
    const known = await store.knownAccessions(cik);
    const rows: FilingRow[] = [];
    for (let i = 0; i < recent.accessionNumber.length; i++) {
      const accession = recent.accessionNumber[i];
      if (recent.filingDate[i] < companySince || known.has(accession)) continue;
      rows.push({
        accession,
        cik,
        form: recent.form[i],
        title: titles.get(accession) ?? recent.form[i],
        filedOn: recent.filingDate[i],
        url: `${filingFolder(cik, accession)}/${recent.primaryDocument[i]}`,
        primaryDocument: recent.primaryDocument[i],
      });
    }
    counts.companyFilings = await store.insertFilings(rows);
  } catch (error) {
    fail(`Company filings (${cik}): ${messageOf(error)}`);
  }

  try {
    for (const filing of await store.filingsAwaitingText(cik, companySince, INSIDER_FORMS)) {
      try {
        const texts = await readFilingTexts(filing, readText);
        await store.saveDocumentTexts(filing.accession, texts);
        counts.documents += texts.length;
      } catch (error) {
        // Left unread, so the next run tries again.
        fail(`Document text for filing ${filing.accession}: ${messageOf(error)}`);
      }
    }
  } catch (error) {
    fail(`Filings awaiting text (${cik}): ${messageOf(error)}`);
  }

  // 2. The peers: their news filings of the last 90 days, with the details
  // the News tab shows (attachment titles, and the subject of foreign reports).
  const peerSince = daysBefore(now, PEER_DAYS);
  for (const peer of config.peers) {
    try {
      const data = await fetcher.json<SecSubmissions>(submissionsUrl(peer.cik));
      const known = await store.knownAccessions(peer.cik);
      const inWindow = buildFilings(data, peer.cik, 200, { newsOnly: true }).filter((f) => f.filedOn >= peerSince);
      counts.peerFilings += await store.insertFilings(
        inWindow
          .filter((f) => !known.has(f.id))
          .map((f) => ({
            accession: f.id,
            cik: peer.cik,
            form: f.form,
            title: f.title,
            filedOn: f.filedOn,
            url: f.url,
            primaryDocument: f.primaryDocument,
          })),
      );
      // Every filing in the window, not only new ones: details that failed to
      // read on an earlier run are read now.
      for (const filing of inWindow) {
        if (!(filing.hasAttachments || filing.titleFromDocument)) continue;
        if (await store.hasFilingDetails(filing.id)) continue;
        try {
          await store.insertFilingDetails(filing.id, peer.cik, await readFilingDetails(filing, readText));
          counts.peerDetails++;
        } catch (error) {
          fail(`Details of ${peer.name} filing ${filing.id}: ${messageOf(error)}`);
        }
      }
    } catch (error) {
      fail(`Filings of ${peer.name} (${peer.cik}): ${messageOf(error)}`);
    }
  }

  // 3. The newsroom feed. A feed with no items means something is wrong
  // (an error page instead of the feed), so it counts as a failure.
  if (config.company.feedUrl) {
    try {
      const items = parseNewsroomFeed(await fetcher.feed(config.company.feedUrl), 100);
      if (items.length === 0) {
        fail("The newsroom feed had no items");
      } else {
        await store.upsertAnnouncements(cik, items);
        counts.announcements = items.length;
      }
    } catch (error) {
      fail(`Newsroom feed: ${messageOf(error)}`);
    }
  }

  return { counts, errors };
}

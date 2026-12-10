// Read what is inside one filing at the SEC: its attached press releases
// (with their own titles) and, for foreign company reports, their subject.
//
// Shared by the website (getFilingDetails in src/lib/sec.ts, which adds
// caching and the database) and the collector (src/collect/collect.ts). It
// is handed a way to read from the SEC instead of loading the website's own,
// so any program can use it and tests can give it made-up pages.

import { filingFolder } from "./filings.ts";
import {
  parseAttachmentTable,
  subjectFromForeignReport,
  titleFromAttachment,
  UNTITLED_ATTACHMENT,
  type FilingDetails,
} from "./documents.ts";

// How much of each page to read. Titles sit at the top of a document, and
// some attachments are several megabytes long.
const INDEX_BYTES = 200_000;
const ATTACHMENT_HEAD_BYTES = 32_000;
const REPORT_HEAD_BYTES = 48_000;

// At most two attachments per filing keeps the News tab short.
const MAX_ATTACHMENTS = 2;

// Throws when a page cannot be read; the caller decides what to do.
export async function readFilingDetails(
  filing: { cik: string; id: string; primaryDocument: string; titleFromDocument: boolean },
  readText: (url: string, maxBytes: number) => Promise<string>,
): Promise<FilingDetails> {
  const folder = filingFolder(filing.cik, filing.id);
  const index = await readText(`${folder}/${filing.id}-index.htm`, INDEX_BYTES);
  const refs = parseAttachmentTable(index).slice(0, MAX_ATTACHMENTS);
  const attachments = await Promise.all(
    refs.map(async (ref) => {
      const url = `${folder}/${ref.document}`;
      const head = await readText(url, ATTACHMENT_HEAD_BYTES);
      return { title: titleFromAttachment(head) ?? UNTITLED_ATTACHMENT, url };
    }),
  );

  let subject: string | null = null;
  if (filing.titleFromDocument) {
    const head = await readText(`${folder}/${filing.primaryDocument}`, REPORT_HEAD_BYTES);
    const firstTitle = attachments[0]?.title;
    subject =
      subjectFromForeignReport(head) ??
      (firstTitle && firstTitle !== UNTITLED_ATTACHMENT ? firstTitle : null);
  }

  return { subject, attachments };
}

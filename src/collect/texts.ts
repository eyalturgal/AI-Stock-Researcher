// Read the text of the tracked company's documents for one filing: its main
// document and its attached press releases and similar material ("exhibit
// 99"), so the AI can read them later from the database.
//
// It is handed a way to read from the SEC, so tests can give it made-up
// pages. It throws when a read fails; the collector then leaves the filing
// unread and tries again on its next run.

import { filingFolder } from "../lib/filings.ts";
import { htmlToLines, parseAttachmentTable, titleFromAttachment, UNTITLED_ATTACHMENT } from "../lib/documents.ts";
import type { DocumentText, FilingRow } from "./types.ts";

// Forms that record share trades by company insiders. The collector keeps
// them as filings, without reading their documents.
export const INSIDER_FORMS: ReadonlySet<string> = new Set(["3", "4", "5", "144", "3/A", "4/A", "5/A", "144/A"]);

// The most of one document the collector reads. Annual reports can run to
// several megabytes; this keeps the database small and the runs quick.
export const MAX_DOCUMENT_BYTES = 2_000_000;

const INDEX_BYTES = 200_000;

// Only web pages are read as text. PDFs and images stay links.
const isWebPage = (file: string) => /\.html?$/i.test(file);

export async function readFilingTexts(
  filing: FilingRow,
  readText: (url: string, maxBytes: number) => Promise<string>,
): Promise<DocumentText[]> {
  const folder = filingFolder(filing.cik, filing.accession);
  const index = await readText(`${folder}/${filing.accession}-index.htm`, INDEX_BYTES);

  const wanted: { file: string; kind: DocumentText["kind"] }[] = [];
  if (isWebPage(filing.primaryDocument)) wanted.push({ file: filing.primaryDocument, kind: "primary" });
  for (const ref of parseAttachmentTable(index)) {
    if (isWebPage(ref.document) && !wanted.some((w) => w.file === ref.document)) {
      wanted.push({ file: ref.document, kind: "exhibit" });
    }
  }

  const texts: DocumentText[] = [];
  for (const { file, kind } of wanted) {
    const url = `${folder}/${file}`;
    const html = await readText(url, MAX_DOCUMENT_BYTES);
    texts.push({
      url,
      title: kind === "primary" ? filing.title : (titleFromAttachment(html) ?? UNTITLED_ATTACHMENT),
      kind,
      text: htmlToLines(html).join("\n"),
      truncated: Buffer.byteLength(html) >= MAX_DOCUMENT_BYTES,
    });
  }
  return texts;
}

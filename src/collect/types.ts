// The shapes the collector hands around. It saves the company's and the
// peers' filings, the text of the company's documents, and a record of each
// run (see docs/superpowers/specs/2026-12-10-collector-design.md).

// One filing at the SEC, as the collector keeps it.
export type FilingRow = {
  accession: string; // the filing's number at the SEC
  cik: string; // the company's SEC number
  form: string; // the SEC's code, for example "8-K"
  title: string;
  filedOn: string; // YYYY-MM-DD
  url: string; // the main document on sec.gov
  primaryDocument: string; // the main document's file name
};

// The text of one document in a filing: the main document, or an attached
// press release or similar ("exhibit 99").
export type DocumentText = {
  url: string;
  title: string;
  kind: "primary" | "exhibit";
  text: string;
  truncated: boolean; // true when the document was longer than the size cap
};

// What one run added, and how many parts of it failed.
export type CollectCounts = {
  companyFilings: number;
  documents: number;
  peerFilings: number;
  peerDetails: number;
  announcements: number;
  failures: number;
};

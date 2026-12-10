// Tests for reading the text of the company's documents. Run with `npm test`.
//
// The SEC is played by a stand-in that answers from a list of made-up pages.

import { test } from "node:test";
import assert from "node:assert/strict";
import { INSIDER_FORMS, MAX_DOCUMENT_BYTES, readFilingTexts } from "./texts.ts";
import type { FilingRow } from "./types.ts";

const FILING: FilingRow = {
  accession: "9999999999-26-000001",
  cik: "9999999999",
  form: "8-K",
  title: "Announced earnings results",
  filedOn: "2026-11-19",
  url: "https://www.sec.gov/Archives/edgar/data/9999999999/999999999926000001/main.htm",
  primaryDocument: "main.htm",
};
const FOLDER = "https://www.sec.gov/Archives/edgar/data/9999999999/999999999926000001";

function indexPage(attachments: { file: string; type: string }[]): string {
  const rows = attachments
    .map((a, i) => `<tr><td>${i + 1}</td><td>Exhibit</td><td>${a.file}</td><td>${a.type}</td><td>1000</td></tr>`)
    .join("");
  return `<table class="tableFile" summary="Document Format Files">${rows}</table>`;
}

function stand_in(pages: Record<string, string>) {
  const asked: string[] = [];
  const readText = async (url: string) => {
    asked.push(url);
    if (url.endsWith(".pdf")) throw new Error("PDFs must not be read");
    if (!(url in pages)) throw new Error(`No such page: ${url}`);
    return pages[url];
  };
  return { readText, asked };
}

test("the main document and its exhibits 99 are read as text", async () => {
  const { readText } = stand_in({
    [`${FOLDER}/${FILING.accession}-index.htm`]: indexPage([{ file: "pr.htm", type: "EX-99.1" }]),
    [`${FOLDER}/main.htm`]: "<p>Item 2.02 Results of Operations</p><p>The company issued a press release.</p>",
    [`${FOLDER}/pr.htm`]: "<p>Exhibit 99.1</p><p>Acme Reports Record Revenue for the Third Quarter</p><p>Revenue rose 20% from a year ago.</p>",
  });
  const texts = await readFilingTexts(FILING, readText);
  assert.deepEqual(
    texts.map((t) => [t.kind, t.title, t.url, t.truncated]),
    [
      ["primary", "Announced earnings results", `${FOLDER}/main.htm`, false],
      ["exhibit", "Acme Reports Record Revenue for the Third Quarter", `${FOLDER}/pr.htm`, false],
    ],
  );
  assert.ok(texts[1].text.includes("Revenue rose 20% from a year ago."));
  assert.ok(!texts[1].text.includes("<p>"));
});

test("a PDF exhibit is not read", async () => {
  const { readText, asked } = stand_in({
    [`${FOLDER}/${FILING.accession}-index.htm`]: indexPage([
      { file: "slides.pdf", type: "EX-99.2" },
      { file: "pr.htm", type: "EX-99.1" },
    ]),
    [`${FOLDER}/main.htm`]: "<p>The main document.</p>",
    [`${FOLDER}/pr.htm`]: "<p>A press release with enough words.</p>",
  });
  const texts = await readFilingTexts(FILING, readText);
  assert.equal(texts.length, 2);
  assert.ok(!asked.some((url) => url.endsWith(".pdf")));
});

test("a document cut at the size cap, even inside a tag, is read and marked truncated", async () => {
  const ending = '<p class="x';
  const long = "<p>Word </p>".repeat(Math.ceil(MAX_DOCUMENT_BYTES / 12));
  const cut = long.slice(0, MAX_DOCUMENT_BYTES - ending.length) + ending;
  assert.equal(cut.length, MAX_DOCUMENT_BYTES);
  const { readText } = stand_in({
    [`${FOLDER}/${FILING.accession}-index.htm`]: indexPage([]),
    [`${FOLDER}/main.htm`]: cut,
  });
  const [main] = await readFilingTexts(FILING, readText);
  assert.equal(main.truncated, true);
  assert.ok(main.text.startsWith("Word"));
});

test("insider forms are in the skip list", () => {
  assert.equal(INSIDER_FORMS.has("4"), true);
  assert.equal(INSIDER_FORMS.has("4/A"), true);
  assert.equal(INSIDER_FORMS.has("144"), true);
  assert.equal(INSIDER_FORMS.has("8-K"), false);
});

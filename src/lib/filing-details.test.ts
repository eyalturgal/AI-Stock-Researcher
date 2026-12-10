// Tests for reading what is inside a filing. Run with `npm test`.
//
// The SEC is played by a stand-in that answers from a list of made-up pages
// and remembers every request.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFilingDetails } from "./filing-details.ts";

const CIK = "9999999999";
const ID = "9999999999-26-000001";
const FOLDER = `https://www.sec.gov/Archives/edgar/data/${Number(CIK)}/${ID.replace(/-/g, "")}`;

// An index page with one table row per attachment, as sec.gov lays it out.
function indexPage(attachments: { file: string; type: string }[]): string {
  const rows = attachments
    .map((a, i) => `<tr><td>${i + 1}</td><td>Press release</td><td>${a.file}</td><td>${a.type}</td><td>1000</td></tr>`)
    .join("");
  return `<table class="tableFile" summary="Document Format Files">${rows}</table>`;
}

function stand_in(pages: Record<string, string>) {
  const asked: { url: string; maxBytes: number }[] = [];
  const readText = async (url: string, maxBytes: number) => {
    asked.push({ url, maxBytes });
    if (!(url in pages)) throw new Error(`No such page: ${url}`);
    return pages[url];
  };
  return { readText, asked };
}

const headline = (text: string) => `<p>Exhibit 99.1</p><p>${text}</p><p>More text follows here.</p>`;

test("an event notice keeps the titles of its first two attachments", async () => {
  const { readText } = stand_in({
    [`${FOLDER}/${ID}-index.htm`]: indexPage([
      { file: "pr1.htm", type: "EX-99.1" },
      { file: "pr2.htm", type: "EX-99.2" },
      { file: "pr3.htm", type: "EX-99.3" },
    ]),
    [`${FOLDER}/pr1.htm`]: headline("Acme Reports Record Revenue for the Third Quarter"),
    [`${FOLDER}/pr2.htm`]: headline("Commentary on Third Quarter Results by the Chief Financial Officer"),
    [`${FOLDER}/pr3.htm`]: headline("A Third Attachment That Should Not Be Read"),
  });
  const details = await readFilingDetails(
    { cik: CIK, id: ID, primaryDocument: "main.htm", titleFromDocument: false },
    readText,
  );
  assert.equal(details.attachments.length, 2);
  assert.deepEqual(details.attachments, [
    { title: "Acme Reports Record Revenue for the Third Quarter", url: `${FOLDER}/pr1.htm` },
    { title: "Commentary on Third Quarter Results by the Chief Financial Officer", url: `${FOLDER}/pr2.htm` },
  ]);
  assert.equal(details.subject, null);
});

test("a foreign report's subject comes from the line after the signer's title", async () => {
  const { readText } = stand_in({
    [`${FOLDER}/${ID}-index.htm`]: indexPage([]),
    [`${FOLDER}/main.htm`]:
      "<p>FORM 6-K</p><p>Signature</p><p>By: /s/ Jane Doe</p><p>Jane Doe</p><p>Chief Financial Officer</p><p>Results of the third quarter</p>",
  });
  const details = await readFilingDetails(
    { cik: CIK, id: ID, primaryDocument: "main.htm", titleFromDocument: true },
    readText,
  );
  assert.equal(details.subject, "Results of the third quarter");
});

test("a foreign report without a readable subject falls back to its first attachment's title", async () => {
  const { readText } = stand_in({
    [`${FOLDER}/${ID}-index.htm`]: indexPage([{ file: "pr1.htm", type: "EX-99.1" }]),
    [`${FOLDER}/pr1.htm`]: headline("Acme Announces a New Factory in Arizona"),
    [`${FOLDER}/main.htm`]: "<p>FORM 6-K</p><p>No signature on this page.</p>",
  });
  const details = await readFilingDetails(
    { cik: CIK, id: ID, primaryDocument: "main.htm", titleFromDocument: true },
    readText,
  );
  assert.equal(details.subject, "Acme Announces a New Factory in Arizona");
});

// Tests for the quality checks. Run with `npm test`.
//
// One small made-up daily brief passes every check. Each test breaks one thing
// in it and expects exactly that check to notice. The sources are made up too,
// so no real company is named here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPiece } from "./checks.ts";
import type { Check, SourceText } from "./checks.ts";
import { PIECES } from "./pieces.ts";

const OFFICIAL_URL = "https://www.sec.gov/Archives/edgar/data/1/000000000126000001/release.htm";
const NEWS_URL = "https://news.example.com/2026/12/story";

const NOTE =
  "AI-written research, not financial advice. Facts may be wrong or out of date, so check the linked sources.";

// The official source writes its table the way the SEC's pages read as text
// ("$ 115,844" in millions, "73.6 %"), with straight quotes in one sentence
// and a curly apostrophe in another.
const SOURCES: SourceText[] = [
  {
    title: "Quarterly results release",
    url: OFFICIAL_URL,
    official: true,
    text: [
      "Revenue $ 115,844",
      "Gross margin 73.6 %",
      '"Demand for our systems is broader than it\'s ever been," said the chief executive.',
      "The board’s review is complete.",
    ].join("\n"),
  },
  {
    title: "A news story",
    url: NEWS_URL,
    official: false,
    text: "Supply remains tight for the coming year, the story said.",
  },
];

const WHATS_NEW = [
  "## What's new",
  `- [Confirmed] Revenue was $115.8 billion in the quarter ([release](${OFFICIAL_URL})).`,
  // Curly quotes and a curly apostrophe here; the source has straight ones.
  `- [Confirmed] The chief executive said “Demand for our systems is broader than it’s ever been” ([release](${OFFICIAL_URL})).`,
  // Straight quotes here; the source has a curly apostrophe.
  `- [Confirmed] The company said "The board's review is complete" ([release](${OFFICIAL_URL})).`,
];

const FULL = [
  "# Revenue reached a record in the quarter",
  "",
  "What matters most: revenue reached a record.",
  "Tone of the news: Mostly positive",
  "",
  ...WHATS_NEW,
  "",
  "## What it means for the business",
  `- [Confirmed] Gross margin was 73.6% ([release](${OFFICIAL_URL})).`,
  "",
  "## How each side reads it",
  `- [Opinion] One outlet called the quarter strong ([story](${NEWS_URL})).`,
  "",
  "## Numbers in context",
  "- Revenue was higher than a year ago.",
  "",
  "## Where sources disagree",
  "- No disagreement found.",
  "",
  "## What is still unknown",
  "- How supply develops next year.",
  "",
  "## What to watch next",
  "- The next quarterly report.",
  "",
  "## Sources",
  `- [Quarterly results release](${OFFICIAL_URL})`,
  `- [A news story](${NEWS_URL})`,
  "",
  NOTE,
];

const QUIET = [
  "# A quiet day",
  "",
  "What matters most: nothing new of note.",
  "Tone of the news: Quiet",
  "",
  "## What's new",
  "- Nothing new was filed.",
  "",
  "## What to watch next",
  "- The next quarterly report.",
  "",
  "## Sources",
  `- [Quarterly results release](${OFFICIAL_URL})`,
  "",
  NOTE,
];

const run = (lines: string[]) => checkPiece(lines.join("\n"), PIECES.daily, SOURCES);
const find = (checks: Check[], name: Check["name"]) => {
  const check = checks.find((c) => c.name === name);
  assert.ok(check, `no ${name} check`);
  return check;
};
// The full brief with one line inserted just before "## Sources".
const withLine = (line: string) => {
  const at = FULL.indexOf("## Sources");
  return [...FULL.slice(0, at), line, "", ...FULL.slice(at)];
};

test("a complete piece passes every check", () => {
  const checks = run(FULL);
  assert.deepEqual(
    checks.map((c) => c.name),
    ["headings", "ai-note", "avoid", "quotes", "figures"],
  );
  for (const check of checks) {
    assert.equal(check.passed, true, `${check.name} failed: ${check.details.join("; ")}`);
  }
});

test("a missing heading is named", () => {
  const headings = find(run(FULL.filter((l) => l !== "## Numbers in context")), "headings");
  assert.equal(headings.passed, false);
  assert.ok(headings.details.some((d) => d.includes("Numbers in context")));
});

test("a quiet day needs only the quiet headings", () => {
  assert.equal(find(run(QUIET), "headings").passed, true);
});

test("a tone outside the list fails", () => {
  const lines = FULL.map((l) => (l.startsWith("Tone of the news:") ? "Tone of the news: Bullish" : l));
  const headings = find(run(lines), "headings");
  assert.equal(headings.passed, false);
  assert.ok(headings.details.some((d) => d.includes("Bullish")));
});

test("an em dash or a verdict is caught", () => {
  assert.equal(find(run(withLine("- Revenue rose — fast.")), "avoid").passed, false);
  const verdict = find(run(withLine("- We recommend buying the stock.")), "avoid");
  assert.equal(verdict.passed, false);
  assert.ok(verdict.details.some((d) => d.includes("We recommend")));
});

test("a changed word in an official quote fails", () => {
  const lines = FULL.map((l) => l.replace("is broader than", "is wider than"));
  const quotes = find(run(lines), "quotes");
  assert.equal(quotes.passed, false);
  assert.ok(quotes.details.some((d) => d.includes("is wider than")));
});

test("a media quote is listed, not failed", () => {
  const quotes = find(
    run(withLine(`- [Reported] An outlet wrote "supply stays tight into next year" ([story](${NEWS_URL})).`)),
    "quotes",
  );
  assert.equal(quotes.passed, true);
  assert.ok(quotes.details.some((d) => d.startsWith("not checked:") && d.includes("supply stays tight")));
});

test("nicknames in quotation marks are not read as a quote", () => {
  const line = `- [Confirmed] The charges name Yih-Shyan "Wally" Liaw, Ruei-Tsang "Steven" Chang and others ([release](${OFFICIAL_URL})).`;
  const quotes = find(run(withLine(line)), "quotes");
  assert.equal(quotes.passed, true);
  assert.deepEqual(quotes.details, []);
});

test("a confirmed figure missing from the sources fails unless calculated", () => {
  const missing = find(run(withLine(`- [Confirmed] The margin was 99.9% ([release](${OFFICIAL_URL})).`)), "figures");
  assert.equal(missing.passed, false);
  assert.ok(missing.details.some((d) => d.includes("99.9%")));
  const calculated = find(
    run(withLine(`- [Confirmed] The margin was 99.9% (calculated) ([release](${OFFICIAL_URL})).`)),
    "figures",
  );
  assert.equal(calculated.passed, true);
});

test("a figure only matches a source number with the same unit", () => {
  // Traps from the final review: a note number, a year and a percentage that
  // share digits with wrong billion figures.
  const sources: SourceText[] = [
    {
      title: "Quarterly results release",
      url: OFFICIAL_URL,
      official: true,
      // The last lines are SEC tables in billions as they read as text: plain
      // numbers, with "in billions" only in the table's heading.
      text: [
        "See Note 7.",
        "Fiscal 2026",
        "Operating margin 46.7 %",
        "Revenue $ 115,844",
        "Cash of $2.4 billion",
        "Revenue\n$115.8\n$96.2\n$57.0",
        "Graphics\n9.8\n7.9\n6.1",
        "Total\n$\n518",
      ].join("\n"),
    },
  ];
  // Whether the check reports this amount (the rest of the made-up piece has
  // figures this source does not hold, so only this amount's line counts).
  const flagged = (amount: string) =>
    find(
      checkPiece(withLine(`- [Confirmed] The figure was ${amount} ([release](${OFFICIAL_URL})).`).join("\n"), PIECES.daily, sources),
      "figures",
    ).details.some((d) => d.endsWith(`: ${amount} is not in an official source`));
  for (const wrong of ["$7 billion", "$2 billion", "$2.03 billion", "$46.7 billion"]) {
    assert.equal(flagged(wrong), true, `${wrong} should not match`);
  }
  for (const right of ["$115.8 billion", "$115.8B", "$115,844 million", "$2.4 billion", "46.7%", "$96.2B", "$7.9B", "$518 billion"]) {
    assert.equal(flagged(right), false, `${right} should match`);
  }
});

test("a calculation marker that shows its working counts as calculated", () => {
  for (const marker of [
    "(calculated: 1 ÷ 2)",
    "(calculated from those two figures)",
    "(1.0 to 2.0, calculated)",
    "(all calculated from the figures above)",
  ]) {
    const line = `- [Confirmed] The margin was 99.9% ${marker} ([release](${OFFICIAL_URL})).`;
    assert.equal(find(run(withLine(line)), "figures").passed, true, marker);
  }
  const wordOnly = `- [Confirmed] Management calculated a margin of 99.9% ([release](${OFFICIAL_URL})).`;
  assert.equal(find(run(withLine(wordOnly)), "figures").passed, false);
  const inAddress = `- [Confirmed] The margin was 99.9% ([the story](https://news.example.com/how-it-was-calculated)).`;
  assert.equal(find(run(withLine(inAddress)), "figures").passed, false, "a link address is not a marker");
});

test("the AI note must be the last line", () => {
  assert.equal(find(run([...FULL, "", "Thanks for reading."]), "ai-note").passed, false);
});

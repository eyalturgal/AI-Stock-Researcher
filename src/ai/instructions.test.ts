// Tests for the shared AI instructions. Run with `npm test`.
//
// The expected headings, labels and note are written out here by hand from
// the design, not read from the code, so a change in the code that drops or
// renames one of them makes a test fail.

import { test } from "node:test";
import assert from "node:assert/strict";
import { stockConfig } from "../config/stock.ts";
import { AVOID, buildSystemPrompt } from "./instructions.ts";

const NOTE =
  "AI-written research, not financial advice. Facts may be wrong or out of date, so check the linked sources.";

const DAILY_HEADINGS = [
  "What's new",
  "What it means for the business",
  "How each side reads it",
  "Numbers in context",
  "Where sources disagree",
  "What is still unknown",
  "What to watch next",
  "Sources",
];

const EARNINGS_HEADINGS = [
  "Key findings",
  "Results",
  "By business",
  "The company's outlook",
  "What management said",
  "What stood out",
  "Data gaps",
  "Sources",
];

const caught = (text: string) => AVOID.some(({ pattern }) => pattern.test(text));

test("the daily prompt carries every rule the design requires", () => {
  const prompt = buildSystemPrompt("daily", "2026-12-09");
  const required = [
    NOTE,
    ...DAILY_HEADINGS.map((h) => `## ${h}`),
    "Tone of the news:",
    "What matters most:",
    "Confirmed",
    "Reported",
    "Rumor",
    "Opinion",
    "Mostly positive",
    "Mostly negative",
    "Mixed",
    "Quiet",
    stockConfig.name,
    "2026-12-09",
    "price target",
    "buy, sell or hold",
    "(calculated)",
  ];
  for (const text of required) {
    assert.ok(prompt.includes(text), `missing from the daily prompt: ${text}`);
  }
  assert.ok(!prompt.includes("—"), "the prompt contains an em dash");
});

test("the earnings prompt has its own headings and no tones", () => {
  const prompt = buildSystemPrompt("earnings", "2026-12-09");
  for (const h of EARNINGS_HEADINGS) {
    assert.ok(prompt.includes(`## ${h}`), `missing from the earnings prompt: ${h}`);
  }
  assert.ok(!prompt.includes("Mostly positive"));
  assert.ok(!prompt.includes("Tone of the news:"));
});

// Lessons from the real cases (Task 6). Case 2 was given an older quarter's
// filing, found a later quarter by searching and wrote about that one, with
// figures linked to copies of the release on news sites. Cases 1 to 3 copied
// some sentences from articles without quotation marks.
test("the prompts carry the lessons from the real cases", () => {
  const earnings = buildSystemPrompt("earnings", "2026-12-09");
  assert.ok(earnings.includes("the quarter in the documents you are given"), "earnings: which quarter");
  assert.ok(earnings.includes("a later quarter"), "earnings: leave a later quarter out");
  for (const kind of ["daily", "earnings"] as const) {
    const prompt = buildSystemPrompt(kind, "2026-12-09");
    assert.ok(prompt.includes("not a copy on a news or data site"), `${kind}: link the official copy`);
    assert.ok(prompt.includes("in your own words"), `${kind}: no copying without quotation marks`);
  }
});

// Eyal's edits after reviewing the real cases (2026-12-09): a rule on which
// outlets to use, for every piece, and a length target for the daily brief.
test("the prompts carry Eyal's review edits", () => {
  for (const kind of ["daily", "earnings"] as const) {
    const prompt = buildSystemPrompt(kind, "2026-12-09");
    assert.ok(prompt.includes("Prefer established outlets and the original report"), `${kind}: source rule`);
  }
  assert.ok(buildSystemPrompt("daily", "2026-12-09").includes("800 to 1,200 words"), "daily: length target");
  assert.ok(!buildSystemPrompt("earnings", "2026-12-09").includes("800 to 1,200 words"), "earnings: no length target");
});

test("the avoid-list catches what it must", () => {
  for (const text of [
    "Revenue rose — fast",
    "We recommend buying the stock",
    "Investors should sell",
    "Our price target is $200",
    "The consensus target price is $250",
    "a price objective of $300",
    "a good entry point",
  ]) {
    assert.ok(caught(text), `not caught: ${text}`);
  }
});

test("the avoid-list leaves plain finance alone", () => {
  for (const text of [
    "share buybacks rose",
    "insiders sold shares",
    "the company's revenue target",
    "a target for gross margin",
  ]) {
    assert.ok(!caught(text), `caught by mistake: ${text}`);
  }
});

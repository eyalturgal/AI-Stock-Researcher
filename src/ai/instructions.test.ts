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

test("the avoid-list catches what it must", () => {
  for (const text of [
    "Revenue rose — fast",
    "We recommend buying the stock",
    "Investors should sell",
    "Our price target is $200",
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
  ]) {
    assert.ok(!caught(text), `caught by mistake: ${text}`);
  }
});

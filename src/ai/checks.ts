// The quality checks our own code runs on every AI-written piece.
//
// Each check is a plain function of the piece's text, its definition and the
// sources it was written from, so it can be tested without the AI. A failed
// check does not stop a piece: it is shown as a warning and logged
// (design: docs/superpowers/specs/2026-12-09-ai-research-design.md, "Quality control").
//
// This file is imported by tests that run in plain Node, so it must not import
// "server-only", and its imports end in ".ts".

import { AI_NOTE, AVOID, TONES } from "./instructions.ts";
import type { PieceSpec } from "./pieces.ts";

export type SourceText = { title: string; url: string; text: string; official: boolean };

export type Check = {
  name: "headings" | "ai-note" | "avoid" | "quotes" | "figures";
  passed: boolean;
  details: string[];
};

const TONE_LINE = "Tone of the news:";

export function checkPiece(markdown: string, spec: PieceSpec, sources: readonly SourceText[]): Check[] {
  const lines = markdown.split("\n");
  const official = sources.filter((s) => s.official);
  return [
    checkHeadings(lines, spec),
    checkNote(lines),
    checkAvoid(lines),
    checkQuotes(lines, official),
    checkFigures(lines, official),
  ];
}

function result(name: Check["name"], failures: string[], notes: string[] = []): Check {
  return { name, passed: failures.length === 0, details: [...failures, ...notes] };
}

// Curly and straight quotes, apostrophes, spacing and letter case made the same.
function normalize(text: string): string {
  return text
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// headings: every required "## " heading and every required line start. A
// "Tone of the news: Quiet" line switches to the quiet headings.
function checkHeadings(lines: string[], spec: PieceSpec): Check {
  const failures: string[] = [];
  const present = new Set(
    lines.filter((l) => l.startsWith("## ")).map((l) => normalize(l.slice(3))),
  );

  for (const start of spec.requiredLines ?? []) {
    if (!lines.some((l) => l.trimStart().startsWith(start))) failures.push(`missing line: ${start}`);
  }

  let headings = spec.headings;
  if (spec.requiredLines?.includes(TONE_LINE)) {
    const toneLine = lines.find((l) => l.trimStart().startsWith(TONE_LINE));
    if (toneLine) {
      const tone = toneLine.trimStart().slice(TONE_LINE.length).trim().replace(/\.$/, "");
      if (!(TONES as readonly string[]).includes(tone)) {
        failures.push(`tone "${tone}" is not one of: ${TONES.join(", ")}`);
      } else if (tone === "Quiet" && spec.quietHeadings) {
        headings = spec.quietHeadings;
      }
    }
  }

  for (const heading of headings) {
    if (!present.has(normalize(heading))) failures.push(`missing heading: ${heading}`);
  }
  return result("headings", failures);
}

// ai-note: the last non-empty line is the AI note, exactly.
function checkNote(lines: string[]): Check {
  const last = [...lines].reverse().find((l) => l.trim() !== "")?.trim() ?? "";
  return result("ai-note", last === AI_NOTE ? [] : [`last line is not the AI note: ${last}`]);
}

// avoid: no pattern from the avoid-list appears. Each match is listed.
function checkAvoid(lines: string[]): Check {
  const failures: string[] = [];
  lines.forEach((line, i) => {
    for (const { pattern, reason } of AVOID) {
      for (const match of line.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
        failures.push(`line ${i + 1}: "${match[0]}": ${reason}`);
      }
    }
  });
  return result("avoid", failures);
}

// quotes: every double-quoted passage of 12 or more characters (an opening
// quote mark is not followed by a space, and a closing one is not preceded by
// one, so the gap between two nicknames in quotes is not read as a quote).
// Found in an official source: passes. Not found, on a line linking an
// official source: fails. Anything else (a quote from a news site) is listed,
// not failed.
function checkQuotes(lines: string[], official: readonly SourceText[]): Check {
  const failures: string[] = [];
  const notes: string[] = [];
  const texts = official.map((s) => normalize(s.text));
  for (const line of lines) {
    for (const match of line.matchAll(/["“”](?=\S)([^"“”\n]{12,}?)(?<=\S)["“”]/g)) {
      const quote = match[1];
      // A comma or full stop just inside the closing quote mark is how English
      // punctuates a quote, so it does not count against the source's wording.
      const wanted = normalize(quote).replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/g, "");
      if (texts.some((t) => t.includes(wanted))) continue;
      const linked = official.find((s) => line.includes(s.url));
      if (linked) failures.push(`not found in "${linked.title}": "${quote}"`);
      else notes.push(`not checked: "${quote}"`);
    }
  }
  return result("quotes", failures, notes);
}

type Amount = { text: string; value: number; decimals: number; unit: "percent" | "billion" | "million" | "none" };

// A line as a reader sees it: link addresses removed, so "%20" in an address
// is not an amount and a word in an address is not a marker.
const visibleText = (line: string) => line.replace(/\]\([^)]*\)/g, "]");

// The amounts on a line: numbers with %, billion or million, and $ amounts.
function amountsIn(line: string): Amount[] {
  const visible = visibleText(line);
  const found: Amount[] = [];
  const pattern =
    /(\$\s?)?(\d[\d,]*(?:\.\d+)?)(?:\s?(%|percent\b)|\s?(billion\b|bn\b|B\b)|\s?(million\b|mn\b|M\b))?/gi;
  for (const m of visible.matchAll(pattern)) {
    const [text, dollar, digits, percent, billion, million] = m;
    const unit = percent ? "percent" : billion ? "billion" : million ? "million" : "none";
    if (unit === "none" && !dollar) continue;
    const decimals = digits.includes(".") ? digits.split(".")[1].length : 0;
    found.push({ text: text.trim(), value: Number(digits.replace(/,/g, "")), decimals, unit });
  }
  return found;
}

// percent: a % sign follows it. billion, million: that word (or bn, B, mn, M)
// follows it. dollar: a $ sign comes before it. decimal: it has a decimal point.
// grouped: written with thousands commas, as tables in millions are (115,844),
// which years and note numbers are not.
type SourceNumber = {
  value: number;
  percent: boolean;
  billion: boolean;
  million: boolean;
  dollar: boolean;
  decimal: boolean;
  grouped: boolean;
};

// Every number in the official sources, with its unit.
function numbersIn(official: readonly SourceText[]): SourceNumber[] {
  const numbers: SourceNumber[] = [];
  for (const source of official) {
    const pattern =
      /(\$\s*)?(\d[\d,]*(?:\.\d+)?)(?:(\s?(?:%|percent\b))|(\s?(?:billion\b|bn\b|B\b))|(\s?(?:million\b|mn\b|M\b)))?/gi;
    for (const m of source.text.matchAll(pattern)) {
      const [, dollar, digits, percent, billion, million] = m;
      numbers.push({
        value: Number(digits.replace(/,/g, "")),
        percent: Boolean(percent),
        billion: Boolean(billion),
        million: Boolean(million),
        dollar: Boolean(dollar),
        decimal: digits.includes("."),
        grouped: digits.includes(","),
      });
    }
  }
  return numbers;
}

const rounded = (value: number, decimals: number) => Math.round(value * 10 ** decimals);

// An amount is found when a source has the same number in the same unit, or
// the same amount in a table written in millions or thousands ($115.8 billion
// and 115,844). Units must agree: a percentage never matches a dollar amount.
// A billion amount matches the same number when the source says billion, or
// when it reads like a table figure in billions ("$96.2", "$ 518", "7.9"); a
// bare whole number such as "Note 7" does not count. It matches a figure in
// millions or thousands only when that one is written with thousands commas or
// says million, so the year 2026 never confirms $2 billion.
function isFound(amount: Amount, numbers: readonly SourceNumber[]): boolean {
  const same = (n: number) => rounded(n, amount.decimals) === rounded(amount.value, amount.decimals);
  return numbers.some((n) => {
    if (amount.unit === "percent") return n.percent && n.value === amount.value;
    if (n.percent) return false;
    if (amount.unit === "billion") {
      const tableFigure = !n.million && (n.billion || n.dollar || n.decimal);
      if (tableFigure && n.value === amount.value) return true;
      return (n.grouped || n.million) && (same(n.value / 1_000) || same(n.value / 1_000_000));
    }
    if (n.billion) return false;
    if (n.value === amount.value) return true;
    if (amount.unit === "million") return n.grouped && same(n.value / 1_000);
    return false;
  });
}

// A line that marks a figure as calculated: the word "calculated" inside
// brackets, as in "(calculated)", "(calculated: a ÷ b)", "(x to y, calculated)"
// or "(all calculated from the figures above)". The bare word alone does not count.
const CALCULATED = /\([^()]*\bcalculated\b[^()]*\)/i;

// figures: on each line marked Confirmed and not marked as calculated, every
// amount appears in an official source.
function checkFigures(lines: string[], official: readonly SourceText[]): Check {
  const failures: string[] = [];
  const numbers = numbersIn(official);
  lines.forEach((line, i) => {
    if (!line.includes("Confirmed") || CALCULATED.test(visibleText(line))) return;
    for (const amount of amountsIn(line)) {
      if (!isFound(amount, numbers)) failures.push(`line ${i + 1}: ${amount.text} is not in an official source`);
    }
  });
  return result("figures", failures);
}

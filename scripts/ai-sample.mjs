// Writes real AI pieces from real sources, with their quality checks, so Eyal
// can review them before a kind of piece goes on the site (5.3, the stage 1
// plan's Task 6). Nothing here touches the site or the database.
//
// What it does:
//   1. Reads the tracked stock from src/config/stock.ts (no company is named here).
//   2. Gathers the official sources from the SEC and the company's newsroom feed.
//   3. Writes the piece with the site's own writer (src/ai/write.ts), which
//      also prices it and runs the checks (src/ai/checks.ts).
//   4. Saves the piece, its check results and its cost.
//
// Run it in Claude's cloud workspace (the setting in front lets Node use the
// workspace's internet connection):
//   NODE_USE_ENV_PROXY=1 npm run ai:sample -- --kind earnings --filing <accession> --no-fetch
//   NODE_USE_ENV_PROXY=1 npm run ai:sample -- --kind daily --from 2026-12-02 --to 2026-12-09 --no-fetch
//
// Options:
//   --kind earnings|daily       which piece to write
//   --filing <accession>        earnings: the SEC filing that carries the earnings release
//   --from <date> --to <date>   daily: the window to cover (default: the last 7 days)
//   --previous <file>           daily: the last brief, so nothing repeats (a file this script wrote)
//   --no-fetch                  no page reading. Needed in Claude's cloud workspace: Anthropic
//                               refuses the page-reading tool for requests from a workspace
//                               whose internet access is limited
//   --sources-only              only gather the sources and show their size (no key needed, free)
//   --recheck                   run the checks again on the saved piece for these options, with
//                               freshly gathered sources (no key needed, free). For when a check changes
//   --max-dollars 4             refuse to start once the estimated spend of all sample runs reaches this
//
// The API key comes from the RESEARCH_AI_KEY setting (or .env.local on a
// computer of your own). It has its own name, not the usual
// ANTHROPIC_API_KEY, so nothing else picks it up by accident, Claude Code
// included. The key is never printed.
//
// What the AI writes goes to ai-samples/, which git ignores: it quotes news
// articles, and this repository is public. Only numbers are printed here.

import Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stockConfig } from "../src/config/stock.ts";
import { htmlToLines, parseAttachmentTable, titleFromAttachment } from "../src/lib/documents.ts";
import { buildFilings, filingFolder } from "../src/lib/filings.ts";
import { parseNewsroomFeed } from "../src/lib/feed.ts";
import { checkPiece } from "../src/ai/checks.ts";
import { PIECES } from "../src/ai/pieces.ts";
import { writePiece } from "../src/ai/write.ts";

try {
  process.loadEnvFile(".env.local");
} catch {
  // No local settings file. That is normal in the cloud workspace.
}

const OUTPUT_DIR = "ai-samples";
const TODAY = new Date().toISOString().slice(0, 10);
// Between the brief's checks and the piece in a saved file, so --previous can
// read the piece back without them.
const CHECKS_MARK = "\n\n---\n\n## Quality checks\n";
// Routine insider-trading forms: left out of the daily brief's sources.
const INSIDER_FORMS = new Set(["3", "4", "5", "144"]);
// A filing's own document is given in full only when it is short, like a
// late-filing notice. Long ones (a 10-Q) are given as a title and a link.
const SHORT_DOCUMENT = 30_000;

// ---------- Options ----------

const args = process.argv.slice(2);
function option(name, fallback) {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
}
function stop(message) {
  console.error(message);
  process.exit(1);
}
const daysBefore = (date, days) => new Date(Date.parse(date) - days * 86_400_000).toISOString().slice(0, 10);

const kind = option("kind", null);
if (!PIECES[kind]) stop(`Give --kind ${Object.keys(PIECES).join(" or ")}.`);
const filingAccession = option("filing", null);
if (kind === "earnings" && !filingAccession) stop("Give --filing <accession> for an earnings piece.");
const to = option("to", TODAY);
const from = option("from", daysBefore(to, 7));
const previousFile = option("previous", null);
const pageReading = !args.includes("--no-fetch");
const sourcesOnly = args.includes("--sources-only");
const recheck = args.includes("--recheck");
const maxDollars = Number(option("max-dollars", "4"));
if (!process.env.SEC_USER_AGENT) stop("The SEC_USER_AGENT setting is missing, so the SEC cannot be asked.");

// ---------- Sources ----------

// The SEC allows 10 requests a second. One every 250 ms stays well under it.
let lastSecRequest = 0;
async function secFetch(url) {
  const wait = lastSecRequest + 250 - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastSecRequest = Date.now();
  const response = await fetch(url, { headers: { "User-Agent": process.env.SEC_USER_AGENT } });
  if (!response.ok) throw new Error(`The SEC answered ${response.status} for ${url}`);
  return response.text();
}

const submissionsOf = async (cik) => JSON.parse(await secFetch(`https://data.sec.gov/submissions/CIK${cik}.json`));

// The press releases and similar attachments of one filing, as plain text.
async function attachments(cik, accession, limit) {
  const folder = filingFolder(cik, accession);
  const refs = parseAttachmentTable(await secFetch(`${folder}/${accession}-index.htm`)).slice(0, limit);
  const documents = [];
  for (const ref of refs) {
    const url = `${folder}/${ref.document}`;
    const html = await secFetch(url);
    documents.push({ title: titleFromAttachment(html) ?? ref.type, url, text: htmlToLines(html).join("\n") });
  }
  return documents;
}

// Earnings: the filing's first two press-release attachments (the release
// and the CFO's commentary).
async function earningsSources() {
  const documents = await attachments(stockConfig.cik, filingAccession, 2);
  if (documents.length === 0) stop(`Filing ${filingAccession} has no press release attached.`);
  return documents.map((doc) => ({ ...doc, official: true }));
}

// Daily: the company's filings in the window (each with its first attachment,
// or its own document when that is short), the peers' newsworthy filings in
// the window (title and link only), and the newsroom's items in the window.
async function dailySources() {
  const sources = [];
  const inWindow = (date) => date >= from && date <= to;

  const recent = (await submissionsOf(stockConfig.cik)).filings.recent;
  for (let i = 0; i < recent.form.length; i++) {
    const form = recent.form[i];
    const date = recent.filingDate[i];
    if (!inWindow(date) || INSIDER_FORMS.has(form.replace(/\/A$/, ""))) continue;
    const accession = recent.accessionNumber[i];
    const url = `${filingFolder(stockConfig.cik, accession)}/${recent.primaryDocument[i]}`;
    const description = recent.primaryDocDescription?.[i] || form;
    const items = recent.items?.[i] ? `, items ${recent.items[i]}` : "";
    const title = `${stockConfig.shortName} filing ${form} of ${date} (${description}${items})`;
    const [attached] = await attachments(stockConfig.cik, accession, 1);
    if (attached) {
      sources.push({ title: `${attached.title} (attached to ${form} of ${date})`, url: attached.url, text: attached.text, official: true });
      continue;
    }
    const text = htmlToLines(await secFetch(url)).join("\n");
    sources.push({
      title,
      url,
      text: text.length <= SHORT_DOCUMENT ? text : `(A long document, given here as a title and link only: ${text.length} characters.)`,
      official: true,
    });
  }

  for (const peer of stockConfig.peers) {
    const filings = buildFilings(await submissionsOf(peer.cik), peer.cik, 20, { newsOnly: true });
    for (const filing of filings.filter((f) => inWindow(f.filedOn))) {
      sources.push({
        title: `${peer.name} (${peer.relationship.toLowerCase()}): ${filing.title}, ${filing.form} of ${filing.filedOn}`,
        url: filing.url,
        text: `${peer.name}, a peer company (${peer.relationship.toLowerCase()}), filed a ${filing.kind.toLowerCase()} (form ${filing.form}) with the SEC on ${filing.filedOn}: ${filing.title}. Only its title and link are given here.`,
        official: true,
      });
    }
  }

  if (stockConfig.newsroom.feedUrl) {
    const response = await fetch(stockConfig.newsroom.feedUrl);
    if (!response.ok) stop(`The newsroom feed answered ${response.status}.`);
    for (const item of parseNewsroomFeed(await response.text(), 50).filter((a) => inWindow(a.publishedOn))) {
      sources.push({
        title: `${item.title} (${item.kind.toLowerCase()} of ${item.publishedOn})`,
        url: item.url,
        text: item.summary,
        official: true,
      });
    }
  }
  return sources;
}

// ---------- Main ----------

const sources = kind === "earnings" ? await earningsSources() : await dailySources();
const label = kind === "earnings" ? filingAccession : `${from}-to-${to}`;
console.log(`${PIECES[kind].title}, ${label}: ${sources.length} sources`);
for (const s of sources) console.log(`  "${s.title}": ${s.text.length.toLocaleString("en-US")} characters`);
if (sourcesOnly) process.exit(0);

const file = `${OUTPUT_DIR}/${kind}-${label}.md`;
const checkLinesOf = (checks) =>
  checks.flatMap((c) => [`- ${c.passed ? "Passed" : "FAILED"}: ${c.name}`, ...c.details.map((d) => `  - ${d}`)]);
const failedNames = (checks) => checks.filter((c) => !c.passed).map((c) => c.name);
// The piece's length as a reader meets it: the words above the Sources list
// (the daily brief's length target does not count that list).
const wordsOf = (markdown) => markdown.split(/^## Sources\s*$/m)[0].split(/\s+/).filter(Boolean).length;
// results.json keeps the latest run of each case, and "spent", the estimated
// cost of every run so far. A case run again replaces its row, so the total
// is kept on its own and only grows.
const readSaved = () => {
  try {
    const saved = JSON.parse(readFileSync(`${OUTPUT_DIR}/results.json`, "utf8"));
    const results = saved.results ?? [];
    return { results, spent: saved.spent ?? results.reduce((sum, r) => sum + (r.cost ?? 0), 0) };
  } catch {
    return { results: [], spent: 0 }; // No earlier run.
  }
};
const saveResults = (results, spent) =>
  writeFileSync(`${OUTPUT_DIR}/results.json`, JSON.stringify({ spent, results }, null, 2) + "\n");

if (recheck) {
  let saved;
  try {
    saved = readFileSync(file, "utf8");
  } catch {
    stop(`There is no saved piece at ${file} to check again.`);
  }
  const [markdown, oldChecks = ""] = saved.split(CHECKS_MARK);
  const footer = oldChecks.slice(oldChecks.lastIndexOf("\nWritten ") + 1);
  const checks = checkPiece(markdown, PIECES[kind], sources);
  writeFileSync(file, `${markdown}${CHECKS_MARK}\n${checkLinesOf(checks).join("\n")}\n\n${footer}`);
  const record = readSaved();
  saveResults(record.results.map((r) => (r.file === file ? { ...r, checks } : r)), record.spent);
  const failed = failedNames(checks);
  console.log(`Checked again: ${failed.length ? `failed: ${failed.join(", ")}` : "all passed"}. Saved ${file}.`);
  process.exit(0);
}

const previous = previousFile ? readFileSync(previousFile, "utf8").split(CHECKS_MARK)[0] : undefined;

const { results: earlier, spent: spentBefore } = readSaved();
if (spentBefore >= maxDollars) {
  stop(`The sample runs already cost about $${spentBefore.toFixed(2)}, which reaches --max-dollars ${maxDollars}. Raise it to go on.`);
}
if (!process.env.RESEARCH_AI_KEY) stop("The RESEARCH_AI_KEY setting is missing.");

const client = new Anthropic({ apiKey: process.env.RESEARCH_AI_KEY });
process.stdout.write(`Writing (page reading ${pageReading ? "on" : "off"})... `);
let piece;
try {
  piece = await writePiece(client, {
    kind,
    today: TODAY,
    sources,
    pageReading,
    ...(previous ? { previous } : {}),
    ...(kind === "daily" ? { window: { from, to } } : {}),
  });
} catch (error) {
  if (error instanceof Anthropic.AuthenticationError) stop("The API key was refused. Check RESEARCH_AI_KEY.");
  stop(`Failed: ${error.message}`);
}

const searches = piece.usage.reduce((n, u) => n + (u.server_tool_use?.web_search_requests ?? 0), 0);
const pages = piece.usage.reduce((n, u) => n + (u.server_tool_use?.web_fetch_requests ?? 0), 0);
const failed = failedNames(piece.checks);
const words = wordsOf(piece.markdown);
console.log(
  `${words.toLocaleString("en-US")} words, ${piece.seconds.toFixed(0)} s, ${piece.usage.length} requests, ${searches} searches, ${pages} pages, ` +
    `$${piece.cost.toFixed(4)}, stop: ${piece.stopReason}, served by ${piece.servedBy}, ok: ${piece.ok}` +
    `${piece.searchFailed ? ", searches brought back nothing" : ""}${piece.error ? `, ${piece.error}` : ""}`,
);
console.log(`Checks: ${failed.length ? `failed: ${failed.join(", ")}` : "all passed"}`);

mkdirSync(OUTPUT_DIR, { recursive: true });
writeFileSync(
  file,
  `${piece.markdown || "(No text was written.)"}${CHECKS_MARK}\n${checkLinesOf(piece.checks).join("\n")}\n\n` +
    `Written ${TODAY} by ${piece.servedBy} in ${piece.seconds.toFixed(0)} seconds. ` +
    `${searches} searches, ${pages} pages read, estimated cost $${piece.cost.toFixed(4)}. ` +
    `Sources given: ${sources.length}.\n`,
);

const row = {
  kind,
  label,
  date: TODAY,
  file,
  ok: piece.ok,
  words,
  error: piece.error,
  stopReason: piece.stopReason,
  servedBy: piece.servedBy,
  searchFailed: piece.searchFailed,
  seconds: piece.seconds,
  searches,
  pages,
  cost: piece.cost,
  checks: piece.checks,
  usage: piece.usage,
};
const results = [...earlier.filter((r) => r.file !== file), row];
const spent = spentBefore + piece.cost;
saveResults(results, spent);
console.log(`Saved ${file}. Spent on sample runs so far: about $${spent.toFixed(2)}.`);

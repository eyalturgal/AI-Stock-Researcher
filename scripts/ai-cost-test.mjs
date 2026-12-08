// The Phase 5.1 cost test: run the same AI pieces on several Claude models
// and record what each one really costs.
//
// What it does:
//   1. Reads the tracked stock from src/config/stock.ts (no company is named here).
//   2. Downloads the source documents from the SEC: the latest earnings
//      release and CFO commentary, and the press release of the filing
//      given with --event.
//   3. Counts the tokens of every prompt. Counting is free.
//   4. Runs each piece on each model, then saves what the AI wrote and the
//      usage numbers the API reports. Costs are worked out from Anthropic's
//      published prices (PRICES below). The Console's cost page has the
//      amount actually billed.
//
// Run it in Claude's cloud workspace (the setting in front lets Node use the
// workspace's internet connection):
//   NODE_USE_ENV_PROXY=1 npm run ai:cost-test -- --event <accession number>
//
// Options:
//   --event <accession>         the SEC filing the news brief is about
//   --earnings <accession>      the earnings filing to summarize (default: the newest)
//   --models haiku,sonnet,opus  which models to run (default: all three)
//   --pieces earnings,brief     which pieces to run (default: both)
//   --sources-only              only download the documents and show their size (no key needed)
//   --count-only                also count the tokens of each prompt (free)
//   --no-fetch                  the brief uses web search only, without reading pages. Needed in
//                               Claude's cloud workspace: Anthropic refuses the page-reading tool
//                               for requests from a workspace whose internet access is limited
//   --max-searches 5            how many web searches a brief may make
//   --save-raw                  also keep the API's full answer, to see what happened
//   --max-dollars 3             stop once the estimated spend passes this
//
// Results add up across runs (one piece at a time, for example): running a
// piece and model again replaces its earlier result.
//
// Lessons from the first test (2026-12-05), built in here:
//   - Searches and page reads are direct calls. With the newer tools' default,
//     the model runs them from a small program of its own, and when that
//     program went past the cap, every result was lost.
//   - The brief also gets the company's later filings of the same kind, so
//     official facts come from the source instead of depending on search.
//   - If a search turn brings back no results at all, it is tried once more.
//
// The API key comes from the RESEARCH_AI_KEY setting (or .env.local on a
// computer of your own). It has its own name, not the usual
// ANTHROPIC_API_KEY, so nothing else picks it up by accident, Claude Code
// included. The key is never printed.
//
// What the AI writes goes to ai-cost-test-output/, which git ignores: it
// quotes news articles, and this repository is public. Only numbers are
// printed here.

import Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stockConfig } from "../src/config/stock.ts";
import { htmlToLines, parseAttachmentTable, titleFromAttachment } from "../src/lib/documents.ts";
import { filingFolder } from "../src/lib/filings.ts";

try {
  process.loadEnvFile(".env.local");
} catch {
  // No local settings file. That is normal in the cloud workspace.
}

// ---------- Settings ----------

const MODELS = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-5",
  opus: "claude-opus-5-5",
};

// Dollars per million tokens, from Anthropic's pricing page
// (https://platform.claude.com/docs/en/about-claude/pricing, read 2026-11-21).
// Haiku 5.5 has a second, higher price list for prompts over 100,000 tokens.
const PRICES = {
  "claude-haiku-5-5": {
    input: 0.1,
    cacheWrite: 0.125,
    cacheRead: 0.01,
    output: 0.5,
    over100k: { input: 0.5, cacheWrite: 0.625, cacheRead: 0.05, output: 2.5 },
  },
  "claude-sonnet-5-5": { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
  "claude-opus-5-5": { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
};
const SEARCH_PRICE = 0.01; // $10 per 1,000 web searches, the same on every model

// The same effort level on every model, so the comparison is fair. Left
// unset, Sonnet 5.5 would think at "high" and the other two at "medium".
const EFFORT = "medium";
const OUTPUT_DIR = "ai-cost-test-output";
const TODAY = new Date().toISOString().slice(0, 10);

// ---------- Options ----------

const args = process.argv.slice(2);
function option(name, fallback) {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
}
const sourcesOnly = args.includes("--sources-only");
const countOnly = args.includes("--count-only");
const noFetch = args.includes("--no-fetch");
const saveRaw = args.includes("--save-raw");
const maxSearches = Number(option("max-searches", "5"));
const maxDollars = Number(option("max-dollars", "3"));
const modelKeys = option("models", "haiku,sonnet,opus").split(",");
const pieceKeys = option("pieces", "earnings,brief").split(",");
const eventAccession = option("event", null);
const earningsAccession = option("earnings", null);

function stop(message) {
  console.error(message);
  process.exit(1);
}

for (const key of modelKeys) if (!MODELS[key]) stop(`Unknown model "${key}". Use haiku, sonnet or opus.`);
for (const key of pieceKeys) if (!["earnings", "brief"].includes(key)) stop(`Unknown piece "${key}". Use earnings or brief.`);
if (pieceKeys.includes("brief") && !eventAccession) {
  stop("The news brief needs --event <accession number>: the SEC filing whose press release starts the story.");
}
if (!process.env.SEC_USER_AGENT) stop("SEC_USER_AGENT is not set. The SEC needs it to answer.");
if (!sourcesOnly && !process.env.RESEARCH_AI_KEY) {
  stop("RESEARCH_AI_KEY is not set. Add the API key under that name in the environment's settings, then start a new session.");
}

// ---------- Source documents from the SEC ----------

// The SEC allows 10 requests a second. This script sends at most six, a
// quarter of a second apart.
let lastSecRequest = 0;
async function secFetch(url) {
  const wait = lastSecRequest + 250 - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastSecRequest = Date.now();
  const response = await fetch(url, { headers: { "User-Agent": process.env.SEC_USER_AGENT } });
  if (!response.ok) throw new Error(`The SEC answered ${response.status} for ${url}`);
  return response.text();
}

// The first `limit` press releases and similar attachments of one filing,
// as plain text. A filing without one stops the script only when it is required.
async function filingDocuments(filing, limit, required = true) {
  const folder = filingFolder(stockConfig.cik, filing.accession);
  const index = await secFetch(`${folder}/${filing.accession}-index.htm`);
  const refs = parseAttachmentTable(index).slice(0, limit);
  if (refs.length === 0 && required) stop(`Filing ${filing.accession} has no press release attached.`);
  const documents = [];
  for (const ref of refs) {
    const url = `${folder}/${ref.document}`;
    const html = await secFetch(url);
    documents.push({ title: titleFromAttachment(html) ?? ref.type, url, text: htmlToLines(html).join("\n") });
  }
  return documents;
}

function asPromptText(documents) {
  return documents
    .map((doc) => `<document title="${doc.title.replaceAll('"', "'")}" source="${doc.url}">\n${doc.text}\n</document>`)
    .join("\n\n");
}

const submissions = JSON.parse(await secFetch(`https://data.sec.gov/submissions/CIK${stockConfig.cik}.json`));
const recent = submissions.filings.recent;
const filings = recent.accessionNumber.map((accession, i) => ({
  accession,
  form: recent.form[i],
  date: recent.filingDate[i],
  items: recent.items?.[i] ?? "",
}));
function findFiling(accession) {
  return filings.find((filing) => filing.accession === accession) ?? stop(`Filing ${accession} is not in the company's recent filings.`);
}

// ---------- The instructions (a first draft; 5.3 writes the real set) ----------

const company = `${stockConfig.name} (${stockConfig.ticker})`;

const SYSTEM = `You write research for a private stock research website. The reader wants perspective: what happened, why it matters, and how sure we can be. Today is ${TODAY}.

Rules for everything you write:
- Stay neutral. Where there are two sides, give both. No hype and no doom.
- Never tell anyone to buy, sell or hold, and never give a price target of your own. This is research, not financial advice.
- Every fact must come from the documents you were given or the pages you found. Do not fill gaps from memory. If something is not in the sources, say it is not known.
- Label each claim with how far it can be trusted:
  [Confirmed] stated in an official source: a filing with the SEC or the company's own release.
  [Reported] stated by a named news outlet, not confirmed by an official source.
  [Unconfirmed] rumor, anonymous sources or speculation.
  [Opinion] the view of a named analyst or commentator.
- Quote people and documents in short direct quotes (one sentence at most), credited and linked. Never copy whole paragraphs.
- Leadership changes, legal matters, scandals and rumors need extra care: say only what a named source says, and keep it [Reported] until an official source confirms it.
- Say where sources disagree and what is still unknown.
- Write plain, short sentences. Do not repeat yourself.

End with a "Sources" list (the title and link of every source used), then this exact line:
AI-written research, not financial advice. Facts may be wrong or out of date, so check the linked sources.`;

const PIECES = {
  earnings: {
    label: "Earnings summary",
    maxTokens: 16000,
    async prompt() {
      // An 8-K with item 2.02 ("Results of Operations") carries the earnings release.
      const newest = filings.find((f) => f.form === "8-K" && f.items.split(",").includes("2.02"));
      const filing = earningsAccession ? findFiling(earningsAccession) : (newest ?? stop("No recent earnings filing found."));
      const documents = await filingDocuments(filing, 2);
      return {
        filing,
        documents,
        text: `Write an earnings summary of ${company} for the quarter in the documents below. Both are attached to the company's filing with the SEC of ${filing.date}.

Format (Markdown): a short overview paragraph, then the sections "Results", "By business", "The company's outlook" and "What to watch" (open questions and risks, both sides). About 600 to 900 words. Use the documents' own figures and comparison periods.

${asPromptText(documents)}`,
      };
    },
  },
  brief: {
    label: "News brief",
    maxTokens: 32000,
    tools: [
      { type: "web_search_20260209", name: "web_search", max_uses: maxSearches, allowed_callers: ["direct"] },
      ...(noFetch
        ? []
        : [{ type: "web_fetch_20260209", name: "web_fetch", max_uses: 3, max_content_tokens: 8000, allowed_callers: ["direct"] }]),
    ],
    async prompt() {
      const filing = findFiling(eventAccession);
      const documents = await filingDocuments(filing, 1);
      // Later filings of the same kind: they share an SEC item number with the
      // event's filing (9.01, which only lists the attachments, does not count).
      // Oldest first, at most three.
      const kinds = filing.items.split(",").filter((item) => item && item !== "9.01");
      const later = filings
        .filter((f) => f.date > filing.date && f.form === filing.form && f.items.split(",").some((item) => kinds.includes(item)))
        .reverse()
        .slice(0, 3);
      for (const f of later) {
        for (const doc of await filingDocuments(f, 1, false)) documents.push({ ...doc, title: `${doc.title} (filed ${f.date})` });
      }
      return {
        filing,
        documents,
        text: `Write a news brief on this event about ${company}. Cover everything known up to today, including anything that happened after the first announcement.

The official sources are the press releases below, attached to the company's filings with the SEC. The first one starts the story (filed ${filing.date}). Any after it are later filings about the same kind of matter. All of them are official.

Your training data ends well before today's date. People's roles, company plans and anything "latest" may have changed since then, so search before you state them, even when you feel sure.

${noFetch ? "Use web search to find news coverage and later developments." : "Use web search to find news coverage and later developments, and web fetch to read the most useful articles."} Prefer established news outlets.

Format (Markdown): a headline, a two or three sentence summary, then the sections "What happened", "What is confirmed", "What is reported", "Where sources disagree", "What is still unknown" and "Why it matters". About 500 to 800 words.

${asPromptText(documents)}`,
      };
    },
  },
};

// ---------- Prices ----------

function sumUsage(calls) {
  const total = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, thinking: 0, searches: 0, fetches: 0 };
  for (const usage of calls) {
    total.input += usage.input_tokens ?? 0;
    total.cacheWrite += usage.cache_creation_input_tokens ?? 0;
    total.cacheRead += usage.cache_read_input_tokens ?? 0;
    total.output += usage.output_tokens ?? 0;
    total.thinking += usage.output_tokens_details?.thinking_tokens ?? 0;
    total.searches += usage.server_tool_use?.web_search_requests ?? 0;
    total.fetches += usage.server_tool_use?.web_fetch_requests ?? 0;
  }
  return total;
}

// Each request is priced on its own. For Haiku, a request whose prompt is
// over 100,000 tokens pays the higher list. A search turn can add up past
// that line even when each step reads less, so both prices are kept.
function priceOf(model, calls) {
  let cost = 0;
  let costIfLower = 0;
  for (const usage of calls) {
    const one = sumUsage([usage]);
    const base = PRICES[model];
    const prompt = one.input + one.cacheWrite + one.cacheRead;
    const rates = base.over100k && prompt > 100_000 ? base.over100k : base;
    const at = (r) => (one.input * r.input + one.cacheWrite * r.cacheWrite + one.cacheRead * r.cacheRead + one.output * r.output) / 1e6;
    cost += at(rates) + one.searches * SEARCH_PRICE;
    costIfLower += at(base) + one.searches * SEARCH_PRICE;
  }
  return { cost, costIfLower };
}

// ---------- Running one piece on one model ----------

const client = sourcesOnly ? null : new Anthropic({ apiKey: process.env.RESEARCH_AI_KEY });

// The search tools without "dynamic filtering" (the model filtering results
// with code before reading them). Used only if a model turns the newer ones down.
// Did any search in this answer bring back results?
function gotSearchResults(content) {
  return content.some((b) => b.type === "web_search_tool_result" && Array.isArray(b.content) && b.content.length > 0);
}

const BASIC_TOOLS = [
  { type: "web_search_20250305", name: "web_search", max_uses: maxSearches },
  ...(noFetch ? [] : [{ type: "web_fetch_20250910", name: "web_fetch", max_uses: 3, max_content_tokens: 8000 }]),
];
const PAGES_NOTE = noFetch ? ", no page reading" : "";

// No automatic fallback to another model is set: in a test that compares
// models it would hide which model did the work. A refusal is recorded instead.
async function run(model, piece, promptText, tools = piece.tools) {
  const started = Date.now();
  const calls = [];
  const content = [];
  let history = [{ role: "user", content: promptText }];
  let message;
  for (let turn = 0; turn < 5; turn++) {
    message = await client.messages
      .stream({
        model,
        max_tokens: piece.maxTokens,
        thinking: { type: "adaptive" },
        output_config: { effort: EFFORT },
        system: SYSTEM,
        messages: history,
        ...(tools ? { tools } : {}),
      })
      .finalMessage();
    calls.push(message.usage);
    content.push(...message.content);
    // A long search turn can pause. Sending it back lets the server carry on.
    if (message.stop_reason !== "pause_turn") break;
    history = [...history, { role: "assistant", content: message.content }];
  }
  return { message, calls, content, seconds: (Date.now() - started) / 1000 };
}

function writeUp(pieceKey, piece, model, result, sources) {
  const total = sumUsage(result.calls);
  const { cost, costIfLower } = priceOf(model, result.calls);
  // The text blocks, with a paragraph break wherever a tool call came between two of them.
  let text = "";
  let previous = null;
  for (const block of result.content) {
    if (block.type === "text") text += (previous && previous !== "text" ? "\n\n" : "") + block.text;
    previous = block.type;
  }
  // A search made from inside the model's own code may carry its input differently.
  const queries = result.content
    .filter((b) => b.type === "server_tool_use" && b.name === "web_search")
    .map((b) => b.input?.query ?? JSON.stringify(b.input));
  const pages = result.content.filter((b) => b.type === "server_tool_use" && b.name === "web_fetch").map((b) => b.input?.url);
  const cited = new Map();
  for (const block of result.content) {
    for (const citation of block.type === "text" ? (block.citations ?? []) : []) {
      if (citation.url) cited.set(citation.url, citation.title ?? citation.url);
    }
  }
  const file = `${pieceKey}--${model}.md`;
  const lines = [
    `# ${piece.label}: ${model}`,
    "",
    `Written ${TODAY}, effort ${EFFORT}, in ${result.seconds.toFixed(0)} seconds. Stop reason: ${result.message.stop_reason}.`,
    `Tokens read: ${total.input} (plus ${total.cacheRead} from the cache). Written: ${total.output}, of which thinking: ${total.thinking}.`,
    `Searches: ${total.searches}. Pages read: ${total.fetches}. Estimated cost: $${cost.toFixed(4)}.`,
    `Sources given: ${sources.map((doc) => doc.title).join("; ")}`,
    "",
    "---",
    "",
    text || "(No text was written.)",
    "",
    "---",
    "",
    `Searches made: ${queries.length ? queries.map((q) => `"${q}"`).join(", ") : "none"}`,
    `Pages read: ${pages.length ? pages.join(", ") : "none"}`,
    `Cited by the search tool: ${cited.size ? [...cited].map(([url, title]) => `${title} (${url})`).join("; ") : "none"}`,
  ];
  if (result.message.stop_reason === "refusal") lines.push("", `Refused: ${JSON.stringify(result.message.stop_details)}`);
  writeFileSync(`${OUTPUT_DIR}/${file}`, lines.join("\n") + "\n");
  if (saveRaw) writeFileSync(`${OUTPUT_DIR}/${pieceKey}--${model}.raw.json`, JSON.stringify(result.content, null, 2) + "\n");
  return {
    piece: pieceKey,
    model,
    date: TODAY,
    servedBy: result.message.model,
    tools: result.tools,
    file,
    seconds: result.seconds,
    stop: result.message.stop_reason,
    ...total,
    cost,
    costIfLower,
    usage: result.calls,
  };
}

// ---------- Main ----------

const prompts = {};
for (const key of pieceKeys) {
  prompts[key] = await PIECES[key].prompt();
  const { filing, documents } = prompts[key];
  console.log(`${PIECES[key].label}: filing ${filing.accession} of ${filing.date}`);
  for (const doc of documents) console.log(`  "${doc.title}": ${doc.text.length.toLocaleString("en-US")} characters`);
}
if (sourcesOnly) process.exit(0);

console.log("\nTokens in each prompt (counted for free):");
for (const key of pieceKeys) {
  for (const modelKey of modelKeys) {
    const model = MODELS[modelKey];
    try {
      const counted = await client.messages.countTokens({
        model,
        system: SYSTEM,
        messages: [{ role: "user", content: prompts[key].text }],
        ...(PIECES[key].tools ? { tools: PIECES[key].tools } : {}),
      });
      console.log(`  ${PIECES[key].label}, ${model}: ${counted.input_tokens.toLocaleString("en-US")} tokens`);
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError) stop("The API key was refused. Check RESEARCH_AI_KEY.");
      console.log(`  ${PIECES[key].label}, ${model}: could not count (${error.message})`);
    }
  }
}
if (countOnly) process.exit(0);

mkdirSync(OUTPUT_DIR, { recursive: true });
const results = [];
let spent = 0;
allRuns: for (const key of pieceKeys) {
  for (const modelKey of modelKeys) {
    const model = MODELS[modelKey];
    if (spent >= maxDollars) {
      console.log(`\nStopped: the estimated spend ($${spent.toFixed(2)}) reached --max-dollars ${maxDollars}.`);
      break allRuns;
    }
    process.stdout.write(`\n${PIECES[key].label} on ${model}... `);
    try {
      let result;
      try {
        result = { ...(await run(model, PIECES[key], prompts[key].text)), tools: PIECES[key].tools ? `direct${PAGES_NOTE}` : "none" };
        if (PIECES[key].tools && !gotSearchResults(result.content)) {
          // Nothing came back from search. Try once more, and count both tries' cost.
          process.stdout.write("(no search results came back; trying once more) ");
          const again = await run(model, PIECES[key], prompts[key].text);
          result = { ...again, calls: [...result.calls, ...again.calls], seconds: result.seconds + again.seconds, tools: `${result.tools}, retried` };
        }
      } catch (error) {
        // If a model turns the newer search tools down, try once with the basic ones.
        if (!(PIECES[key].tools && error instanceof Anthropic.BadRequestError && /web_(search|fetch)|allowed_callers/i.test(error.message))) throw error;
        process.stdout.write(`(newer search tools refused: ${error.message.slice(0, 120)}; retrying with the basic ones) `);
        result = { ...(await run(model, PIECES[key], prompts[key].text, BASIC_TOOLS)), tools: `basic${PAGES_NOTE}` };
      }
      const row = writeUp(key, PIECES[key], model, result, prompts[key].documents);
      results.push(row);
      spent += row.cost;
      console.log(
        `${row.seconds.toFixed(0)} s, read ${row.input}, wrote ${row.output} (thinking ${row.thinking}), ` +
          `${row.searches} searches, ${row.fetches} pages, $${row.cost.toFixed(4)}, stop: ${row.stop}, served by ${row.servedBy}`,
      );
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError) stop("The API key was refused. Check RESEARCH_AI_KEY.");
      if (error instanceof Anthropic.BadRequestError && /usage limits/i.test(error.message)) {
        stop(`The spend limit set in the Console was reached: ${error.message}`);
      }
      if (error instanceof Anthropic.RateLimitError) stop(`Rate limited or over the monthly cap: ${error.message}`);
      if (!(error instanceof Anthropic.APIError || error instanceof Anthropic.APIConnectionError)) throw error;
      console.log(`failed: ${error.status ?? ""} ${error.message}`);
      results.push({ piece: key, model, date: TODAY, error: `${error.status ?? ""} ${error.message}`.trim() });
    }
  }
}

// Keep the results of earlier runs, replacing any piece and model run again.
let earlier = [];
try {
  earlier = JSON.parse(readFileSync(`${OUTPUT_DIR}/results.json`, "utf8")).results ?? [];
} catch {
  // No earlier run.
}
const rerun = new Set(results.map((r) => `${r.piece}|${r.model}`));
const all = [...earlier.filter((r) => !rerun.has(`${r.piece}|${r.model}`)), ...results];
const total = all.reduce((sum, r) => sum + (r.cost ?? 0), 0);

writeFileSync(`${OUTPUT_DIR}/results.json`, JSON.stringify({ effort: EFFORT, results: all }, null, 2) + "\n");
const table = [
  "# AI cost test results",
  "",
  `Effort "${EFFORT}" on every model. Costs are estimates from the usage the API reported and Anthropic's prices of 2026-11-21. The Console's cost page has the billed amount.`,
  "",
  "| Piece | Model | Date | Seconds | Read | Written (thinking) | Searches | Pages | Search tools | Cost | Output |",
  "|---|---|---|---|---|---|---|---|---|---|---|",
  ...all.map((r) =>
    r.error
      ? `| ${PIECES[r.piece].label} | ${r.model} | ${r.date ?? ""} | | | | | | | | failed: ${r.error} |`
      : `| ${PIECES[r.piece].label} | ${r.model} | ${r.date ?? ""} | ${r.seconds.toFixed(0)} | ${r.input} | ${r.output} (${r.thinking}) | ${r.searches} | ${r.fetches} | ${r.tools} | $${r.cost.toFixed(4)}${r.cost !== r.costIfLower ? ` (or $${r.costIfLower.toFixed(4)})` : ""} | [${r.file}](${r.file}) |`,
  ),
  "",
  `Total estimated: $${total.toFixed(4)}`,
];
writeFileSync(`${OUTPUT_DIR}/report.md`, table.join("\n") + "\n");
console.log(`\nThis run: $${spent.toFixed(4)}. All runs: $${total.toFixed(4)}. Report: ${OUTPUT_DIR}/report.md`);

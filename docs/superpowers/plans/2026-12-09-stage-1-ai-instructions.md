# Stage 1 of the AI research suite: instructions and quality checks. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Write the shared AI instructions (roadmap 5.3) and the quality checks every AI piece runs, prove them on four real cases that Eyal approves, and, in parallel, check the terms of candidate price-data providers.

**Architecture:** A small set of modules in `src/ai/`: piece definitions, the instructions, the checks (pure functions), the cost math, and a writer that calls Claude through a client passed in, so it can be tested without the network. Only `src/ai/client.ts` reads the API key. A script writes real cases and saves them outside git for Eyal's review. Nothing appears on the site in this stage.

**Tech Stack:** TypeScript run by Node's built-in type stripping, Node's built-in test runner (`node --test`, no new package), `@anthropic-ai/sdk` 1.8.0, Claude Opus 5.5.

**Spec:** `docs/superpowers/specs/2026-12-09-ai-research-design.md` (approved 2026-12-09)

**Later stages, each with its own plan:** 2 the collector; 3 the earnings brief end to end on the site (storage, limits, the Research tab); 4 business and financials, industry, risks and catalysts, then the daily brief; 5 the price data layer; 6 valuation and the DCF; 7 technicals, ownership and analysts, bull bear and base cases; 8 the full report page and the monthly refresh; 9 the security and error check.

## Global Constraints

- Model `claude-opus-5-5`, `thinking: { type: "adaptive" }`, `output_config: { effort: "medium" }`, streamed and collected with `finalMessage()`.
- Refused requests fall back on Anthropic's side: `client.beta.messages.stream` with `betas: ["server-side-fallback-2026-07-01"]` and `fallbacks: "default"`.
- The AI note, exactly: `AI-written research, not financial advice. Facts may be wrong or out of date, so check the linked sources.`
- Trust labels, exactly: `Confirmed`, `Reported`, `Rumor`, `Opinion`. Daily tone values, exactly: `Mostly positive`, `Mostly negative`, `Mixed`, `Quiet`.
- Never in AI text: a buy, sell or hold verdict, a recommendation, a price target, an entry or exit level, advice on what an investor should do, or an em dash (U+2014).
- Voice: objective, neutral, professional; each financial term explained in plain words the first time it appears.
- Web search tool: `{ type: "web_search_20260209", name: "web_search", max_uses: 5, allowed_callers: ["direct"] }`. Page reading: `{ type: "web_fetch_20260209", name: "web_fetch", max_uses: 3, max_content_tokens: 8000, allowed_callers: ["direct"] }`, left out in Claude's workspace, where Anthropic refuses it.
- One retry when a search turn brings back no results.
- No ticker or company name in code. Everything comes from `src/config/stock.ts`.
- `RESEARCH_AI_KEY` is read only in `src/ai/client.ts`, which starts with `import "server-only"`. Scripts build their own client.
- Files that tests import must not import `server-only` (plain Node cannot load it; Next.js supplies it only while building). They import each other by relative paths ending in `.ts`, use `import type` for types, and use no enums (Node's type stripping).
- Real outputs go to `/ai-samples/`, which git ignores: they quote news articles, and the repo is public.
- In Claude's workspace, commands that use the internet start with `NODE_USE_ENV_PROXY=1`. Before every commit: `npm test`, `npm run lint`, `npm run build`. No em dashes in anything written.

## Review Focus

1. Curly quotes in a source and straight quotes in the AI text, or the other way round: the quote check treats them as the same (Task 3).
2. A figure written in billions in the text and in millions in a source (`$115.8 billion` against `115,844`): the figure check finds it (Task 3).
3. The model returns no text (a refusal, or only tool calls): `writePiece` returns a result marked not ok, with the stop reason, and never an empty piece marked ok (Task 5).
4. Searches bring back nothing twice: the piece is still returned, marked `searchFailed` (Task 5).
5. The Console's spend limit is reached in the middle of a run: the error says so in plain words and no further request is sent (Task 5).

## File Structure

- `src/ai/pieces.ts`: piece kinds and each piece's required headings. Only the daily brief and earnings for now; the others are added in their stages.
- `src/ai/instructions.ts`: the shared instructions, the AI note, the avoid-list, `buildSystemPrompt`.
- `src/ai/checks.ts`: the quality checks, as pure functions.
- `src/ai/prices.ts`: the price table and cost math, moved out of the cost test.
- `src/ai/write.ts`: `writePiece`, which writes one piece through a client passed in.
- `src/ai/client.ts`: the real client. Server only; reads the key.
- `src/ai/*.test.ts`: the tests, next to each module.
- `scripts/ai-sample.mjs`: writes real cases and saves them with their check results.
- Modified: `package.json`, `tsconfig.json`, `.gitignore`, `scripts/ai-cost-test.mjs`, `ROADMAP.md`, `CLAUDE.md`.

---

### Task 1: Rewrite Phase 5 in the roadmap to the approved design

**Files:**
- Modify: `ROADMAP.md` (Phase 5 section, Current status, decision log)

- [ ] **Step 1: Replace the open Phase 5 sub-steps (5.3 to 5.11) with the design's stages.** Keep 5.1 and 5.2, which are done, and their findings. Each new line links the design. The new sub-steps are:
  - 5.3 Shared instructions and quality checks (this plan)
  - 5.4 Collector
  - 5.5 Earnings brief end to end
  - 5.6 Business and financials, industry, risks and catalysts, then the daily brief
  - 5.7 Price data: terms check and data layer
  - 5.8 Valuation and DCF
  - 5.9 Technicals, ownership and analysts, bull bear and base cases
  - 5.10 Full report page and monthly refresh
  - 5.11 Security and error check

  Carry the useful notes over: the cost test's lessons about how briefs run belong under 5.6. Reword Phase 5's "Done when" to match the new pieces.
- [ ] **Step 2: Check the decision log rows dated 2026-12-09 are there.** They were added at the handover: the suite design, the data approach, the order, the calls Eyal confirmed, who sees the site, the budget, and the way of building.
- [ ] **Step 3: Verify.** `grep -c "^- \[ \] 5\." ROADMAP.md` prints `9`, and `git diff -U0 | grep '^+' | grep -c '—'` prints `0`.
- [ ] **Step 4: Commit:** `git commit -am "Roadmap: Phase 5 follows the approved AI research design"`

### Task 2: Test runner, piece definitions and the shared instructions

**Files:**
- Modify: `package.json` (script `test`), `tsconfig.json` (`"allowImportingTsExtensions": true`)
- Create: `src/ai/pieces.ts`, `src/ai/instructions.ts`, `src/ai/instructions.test.ts`

**Interfaces:**
- Produces, in `src/ai/pieces.ts`:
  ```ts
  export type PieceKind = "daily" | "earnings";
  export type PieceSpec = {
    kind: PieceKind;
    title: string;
    headings: readonly string[];        // required "## " headings, in order
    quietHeadings?: readonly string[];  // daily only
    requiredLines?: readonly string[];  // line starts that must appear
    usesWebSearch: boolean;
    maxTokens: number;
    instructions: string;               // the piece's own part of the prompt
  };
  export const PIECES: Record<PieceKind, PieceSpec>;
  ```
  - `daily`: title `Daily brief`.
    - headings: `What's new`, `What it means for the business`, `How each side reads it`, `Numbers in context`, `Where sources disagree`, `What is still unknown`, `What to watch next`, `Sources`.
    - quietHeadings: `What's new`, `What to watch next`, `Sources`.
    - requiredLines: `Tone of the news:`, `What matters most:`.
    - usesWebSearch `true`, maxTokens `32000`.
  - `earnings`: title `Earnings`.
    - headings: `Key findings`, `Results`, `By business`, `The company's outlook`, `What management said`, `What stood out`, `Data gaps`, `Sources`.
    - usesWebSearch `true` (for consensus as reported), maxTokens `32000`.
- Produces, in `src/ai/instructions.ts`:
  ```ts
  export const AI_NOTE: string;
  export const TRUST_LABELS: readonly ["Confirmed", "Reported", "Rumor", "Opinion"];
  export const TONES: readonly ["Mostly positive", "Mostly negative", "Mixed", "Quiet"];
  export const AVOID: readonly { pattern: RegExp; reason: string }[];
  export function buildSystemPrompt(kind: PieceKind, today: string): string;
  ```

- [ ] **Step 1: Write the failing tests** in `src/ai/instructions.test.ts`:
  - `test("the daily prompt carries every rule the design requires")`: `buildSystemPrompt("daily", "2026-12-09")` contains `AI_NOTE`, every daily heading and required line, every trust label, every tone, `stockConfig.name`, `"2026-12-09"`, `"price target"`, `"buy, sell or hold"` and `"(calculated)"`. It contains no `—`.
  - `test("the earnings prompt has its own headings and no tones")`: contains every earnings heading, and does not contain `Mostly positive`.
  - `test("the avoid-list catches what it must")`: some pattern matches each of `"Revenue rose — fast"`, `"We recommend buying the stock"`, `"Investors should sell"`, `"Our price target is $200"` and `"a good entry point"`.
  - `test("the avoid-list leaves plain finance alone")`: no pattern matches `"share buybacks rose"`, `"insiders sold shares"` or `"the company's revenue target"`.
- [ ] **Step 2: Add the script and run it to see it fail.** In package.json: `"test": "node --test --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \"src/**/*.test.ts\""`. Run `npm test`. Expected: FAIL, with `src/ai/instructions.ts` not found.
- [ ] **Step 3: Write `src/ai/pieces.ts` and `src/ai/instructions.ts`.** The shared instructions must cover, in the implementer's words:
  - The voice, as in Global Constraints.
  - Every figure traceable to a source, with tables ahead of articles. When sources differ, show both and label them. Numbers the model calculates itself are marked `(calculated)`.
  - Each claim labeled with one of the trust labels, and named sources for opinions.
  - Where sources disagree, and what is still unknown.
  - Quotes: one sentence at most, credited and linked.
  - Sensitive topics (leadership, legal matters, scandals, rumors): only what a named source says, kept `Reported` until an official source confirms it.
  - The never-list.
  - The avoid-list, rendered as "do not use" lines.
  - The required headings in order, then the AI note as the last line.

  `buildSystemPrompt` joins: the shared part, the date, the company (`stockConfig.name` and `stockConfig.ticker`), the piece's instructions and headings, and, for daily only, the tones.

  The daily piece's instructions: cover everything new since the last brief, or the window given; official filings first, then industry, then media; say what is not repeated from the last brief; and write the quiet version when little happened. The earnings piece's instructions: use the documents' own figures and comparison periods; consensus only as reported, with its source.
- [ ] **Step 4: Run `npm test`.** Expected: 4 passing tests.
- [ ] **Step 5: Run `npm run lint` and `NODE_USE_ENV_PROXY=1 npm run build`.** Expected: both pass.
- [ ] **Step 6: Commit:** `git add package.json tsconfig.json src/ai && git commit -m "AI: piece definitions and shared instructions, with tests"`

### Task 3: The quality checks

**Files:**
- Create: `src/ai/checks.ts`, `src/ai/checks.test.ts`

**Interfaces:**
- Consumes: `PieceSpec` (pieces.ts); `AI_NOTE`, `AVOID`, `TONES` (instructions.ts).
- Produces:
  ```ts
  export type SourceText = { title: string; url: string; text: string; official: boolean };
  export type Check = {
    name: "headings" | "ai-note" | "avoid" | "quotes" | "figures";
    passed: boolean;
    details: string[];
  };
  export function checkPiece(markdown: string, spec: PieceSpec, sources: readonly SourceText[]): Check[];
  ```
  The rules:
  - **headings:** every required `## ` heading is present, and every required line start. When a line reads `Tone of the news: Quiet`, the quiet headings apply instead. The tone must be one of `TONES`.
  - **ai-note:** the last non-empty line equals `AI_NOTE`.
  - **avoid:** no `AVOID` pattern matches. Each match is listed with its reason.
  - **quotes:** take every double-quoted passage of 12 or more characters, straight or curly. It passes if it appears in any official source's text, after quotes, apostrophes, spacing and letter case are made the same. It fails if it appears in none of them and its line links an official source's URL. Any other quote is listed as `not checked: <quote>`, without failing.
  - **figures:** on each line that contains `Confirmed` but not `(calculated)`, every amount must appear in an official source. An amount is a number with `%`, `billion` or `million`, or a `$` amount. It counts as found when written the same way, or as the same amount in millions or thousands (`$115.8 billion` matches `115,844` or `115,8xx` million). Missing amounts are listed.

- [ ] **Step 1: Write the failing tests** in `src/ai/checks.test.ts`. Use one small passing fixture: a daily brief with all headings, the two required lines, the AI note last, a quote in curly quotes whose source has straight quotes, and `[Confirmed] Revenue was $115.8 billion` with an official source containing `Revenue $ 115,844`.
  - `test("a complete piece passes every check")`: every check has `passed: true`.
  - `test("a missing heading is named")`: with `## Numbers in context` removed, `headings` fails and its details mention `Numbers in context`.
  - `test("a quiet day needs only the quiet headings")`: `Tone of the news: Quiet` plus the quiet headings passes `headings`.
  - `test("an em dash or a verdict is caught")`: inserting `—` fails `avoid`, and so does inserting `We recommend buying`.
  - `test("a changed word in an official quote fails")`: one word altered, on a line linking the official URL, fails `quotes`.
  - `test("a media quote is listed, not failed")`: a quote on a line linking a news site gives `quotes` passed, with a `not checked:` detail.
  - `test("a confirmed figure missing from the sources fails unless calculated")`: `[Confirmed] margin was 99.9%` fails `figures`; adding `(calculated)` to the line passes it.
  - `test("the AI note must be the last line")`: text after the note fails `ai-note`.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL, with `checks.ts` not found.
- [ ] **Step 3: Write `checkPiece` and its helpers in `src/ai/checks.ts`.**
- [ ] **Step 4: Run `npm test`.** Expected: all tests pass.
- [ ] **Step 5: Lint and build pass, then commit:** `git add src/ai && git commit -m "AI: quality checks for every piece, with tests"`

### Task 4: The cost math, shared

**Files:**
- Create: `src/ai/prices.ts`, `src/ai/prices.test.ts`
- Modify: `scripts/ai-cost-test.mjs` (import the price table and `priceOf` instead of its own copy)

**Interfaces:**
- Produces:
  ```ts
  import type Anthropic from "@anthropic-ai/sdk";
  export type Usage = Anthropic.Beta.BetaUsage;
  export const PRICES: Record<string, Rates & { over100k?: Rates }>;
  export const SEARCH_PRICE: number; // 0.01
  export function sumUsage(calls: readonly Usage[]): {
    input: number; cacheWrite: number; cacheRead: number;
    output: number; thinking: number; searches: number; fetches: number;
  };
  export function priceOf(model: string, calls: readonly Usage[]): { cost: number; costIfLower: number };
  ```
  `Rates` is `{ input: number; cacheWrite: number; cacheRead: number; output: number }`, in dollars per million tokens. The values are the ones in the cost test today (read 2026-11-21, rechecked 2026-12-05).

- [ ] **Step 1: Write the failing tests:** `test("prices match the hand-checked cases from the cost test")`. Cast the usage fixtures with `as Usage`.
  - Sonnet 5.5, one call of 15,000 in and 2,500 out: `cost` is `0.055`.
  - Opus 5.5, same call: `0.11`.
  - Haiku 5.5, two calls (9,000 in, 300 out, 1 search; then 120,000 in, 2,500 out, 1 search): `cost` `0.0873` and `costIfLower` `0.0343`, compared to 4 decimal places.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL, with `prices.ts` not found.
- [ ] **Step 3: Move the table and math from `scripts/ai-cost-test.mjs` into `src/ai/prices.ts`,** and import them back into the script.
- [ ] **Step 4: Run `npm test`, then `NODE_USE_ENV_PROXY=1 npm run ai:cost-test -- --event 0001045810-26-000082 --sources-only`.** Expected: tests pass, and the script still lists its sources.
- [ ] **Step 5: Lint and build pass, then commit:** `git add src/ai scripts/ai-cost-test.mjs && git commit -m "AI: shared cost math, used by the cost test"`

### Task 5: The writer

**Files:**
- Create: `src/ai/write.ts`, `src/ai/write.test.ts`, `src/ai/client.ts`

**Interfaces:**
- Consumes: `buildSystemPrompt` (instructions.ts); `PIECES` and `PieceKind` (pieces.ts); `checkPiece`, `SourceText` and `Check` (checks.ts); `priceOf` and `Usage` (prices.ts).
- Produces:
  ```ts
  // write.ts
  export type ClaudeClient = Pick<Anthropic, "beta">;
  export type WriteInput = {
    kind: PieceKind;
    today: string;                        // "2026-12-09"
    sources: readonly SourceText[];
    previous?: string;                    // the last daily brief, so nothing repeats
    window?: { from: string; to: string };
    pageReading: boolean;                 // false in Claude's workspace
  };
  export type WrittenPiece = {
    kind: PieceKind;
    markdown: string;
    ok: boolean;
    stopReason: string | null;
    searchFailed: boolean;
    servedBy: string;
    seconds: number;
    usage: readonly Usage[];
    cost: number;
    checks: Check[];
    error?: string;
  };
  export async function writePiece(client: ClaudeClient, input: WriteInput): Promise<WrittenPiece>;
  // client.ts (starts with import "server-only")
  export function claudeClient(): Anthropic; // reads RESEARCH_AI_KEY; throws a plain error naming the setting if it is missing
  ```
  How it behaves:
  - Each source goes into the user message as `<document title="…" source="URL" official="yes|no">text</document>`, followed by the previous brief and the window, when given.
  - The web search tool (and page reading, if `pageReading`) is included when the piece uses web search.
  - A `pause_turn` answer is sent back as-is, and the turn continues, up to 5 times.
  - If no `web_search_tool_result` with results came back, the whole request is tried once more. If it still has none, the piece is returned with `searchFailed: true`. Both tries' usage counts toward the cost.
  - With no text, or a `refusal` stop, the result is `ok: false`, with `error` naming the stop reason.
  - The spend limit is recognized by an error with status 400 whose message contains `usage limits`, or status 429 with `error.details.error_code` `enforced_spend_limit_reached`. Either one throws `Error("The monthly spend limit set in the Claude Console was reached: …")`. Other errors pass through unchanged.

- [ ] **Step 1: Write the failing tests** in `src/ai/write.test.ts`. Use a stub client whose `beta.messages.stream(params)` records `params` and returns `{ finalMessage: async () => scripted }`. Next's build type-checks test files too, so cast the stub with `as unknown as ClaudeClient`, and the scripted usage objects with `as Usage`.
  - `test("the request carries the model, settings, fallback and direct search")`: `model` is `claude-opus-5-5`; `output_config.effort` is `medium`; `fallbacks` is `default`; `betas` includes `server-side-fallback-2026-07-01`; `web_search` has `allowed_callers` `["direct"]` and `max_uses` 5; there is no `web_fetch` when `pageReading` is false.
  - `test("a paused turn is continued")`: answers `pause_turn` then `end_turn` mean 2 requests; the second one's last message is the first answer's content; `markdown` holds both answers' text.
  - `test("no search results twice gives searchFailed")`: two answers without results mean 2 requests, `searchFailed` true, `ok` true, and `usage` length 2.
  - `test("a refusal comes back not ok, with the reason")`: `stop_reason` `refusal` and no text give `ok` false and an `error` containing `refusal`.
  - `test("a reached spend limit stops with a plain message")`: the stub throws `{ status: 400, message: "You have reached your specified API usage limits ..." }`. The call rejects with `/spend limit/`, and the stub saw exactly 1 request.
  - `test("cost and checks are attached")`: `cost` equals `priceOf("claude-opus-5-5", usage).cost`, and `checks` has 5 entries.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL, with `write.ts` not found.
- [ ] **Step 3: Write `writePiece` in `src/ai/write.ts`, and `claudeClient` in `src/ai/client.ts`.**
- [ ] **Step 4: Run `npm test`.** Expected: all tests pass.
- [ ] **Step 5: Lint and build pass, then commit:** `git add src/ai && git commit -m "AI: the writer, with refusal fallback, search retry and checks"`

### Task 6: Real cases and Eyal's review (the quality gate)

**Files:**
- Create: `scripts/ai-sample.mjs`
- Modify: `package.json` (script `ai:sample`, run with the same warning flags as `ai:cost-test`), `.gitignore` (`/ai-samples/`)

**Interfaces:**
- Consumes: `writePiece` (write.ts), `PIECES` (pieces.ts), `SourceText` (checks.ts).
- Reuses: `parseAttachmentTable`, `titleFromAttachment` and `htmlToLines` (src/lib/documents.ts); `filingFolder` (src/lib/filings.ts); `parseNewsroomFeed` and `webAddress` (src/lib/feed.ts).
- The script builds its own Anthropic client from `RESEARCH_AI_KEY`, as the cost test does, with the same comment on why the key has its own name.
- Options:
  - `--kind earnings|daily`
  - `--filing <accession>` (earnings)
  - `--from <date> --to <date>` (the daily window)
  - `--previous <file>`
  - `--no-fetch`
  - `--sources-only`
  - `--max-dollars 4`
- Sources:
  - Earnings: the filing's first two press-release attachments, as official sources.
  - Daily: the company's filings in the window with their first attachment; the peers' filings in the window (title and link only); and the newsroom feed's items in the window. All of these are official.
- Output: `ai-samples/<kind>-<label>.md`, holding the piece and then a "Checks" list; plus `ai-samples/results.json`, holding usage, cost, seconds and checks.

- [ ] **Step 1: Write the script. Run it with `--sources-only` for each case below.** Expected: each case lists its sources with their sizes. This costs nothing.
- [ ] **Step 2: Run the four real cases,** about $2 to $4 on Opus in total, with `NODE_USE_ENV_PROXY=1` and `--no-fetch`:
  1. Earnings, Q3 fiscal 2027: `--kind earnings --filing 0001045810-26-000088`
  2. Earnings, Q2 fiscal 2027: `--kind earnings --filing 0001045810-26-000073`
  3. Daily, the last 7 days: `--kind daily --from <today minus 7> --to <today>`
  4. Daily follow-up, the last day, with case 3 as `--previous`

  Expected: 4 pieces, each `ok`, each with its check results listed.
- [ ] **Step 3: Review every failed check by hand** against the sources. When the instructions caused the failure, change them in `src/ai/instructions.ts` or `src/ai/pieces.ts` and rerun only that case. When the check itself is wrong, fix the check, with a test.
- [ ] **Step 4: Send Eyal one combined file** with the four pieces, each one's checks and cost, and a short list of what changed during Step 3. Wait for his approval or edits. Apply his edits to the instructions and rerun the cases they touch.
- [ ] **Step 5: Commit the script** (never the outputs): `git add scripts/ai-sample.mjs package.json .gitignore src/ai && git commit -m "AI: real-case runner, and instructions as approved by Eyal"`

### Task 7: Terms check for price data and the Treasury rate (runs in parallel with Tasks 2 to 6)

**Files:**
- Modify: `ROADMAP.md` (the Phase 5 research table), `CLAUDE.md` (the allow-list note, if hosts are added)

- [ ] **Step 1: Shortlist:** Alpha Vantage, Finnhub, Tiingo, Financial Modeling Prep, and the US Treasury's daily yield curve data. Each provider's free plan is confirmed at the source, not taken from memory.
- [ ] **Step 2: Ask Eyal to approve the exact hosts** needed to read each one's terms and pricing pages and to make one test call. Say what each host is for.
- [ ] **Step 3: For each, run the `check-data-source` skill** with these questions:
  - Is personal use allowed on a private site whose owner sometimes shows his screen to friends?
  - May the data be stored in our database?
  - May it be sent to an AI provider (Anthropic) to write research?
  - Does it cover NVIDIA, the seven peers (including the TSM and ASML listings) and an S&P 500 proxy?
  - Does it have five years of daily history?
  - Does it offer forward estimates and the S&P 500's P/E?
  - What are the request limits, and the price?
- [ ] **Step 4: Make one real call to each provider whose terms pass.** It needs a free key from Eyal: a network secret where the key goes in a header, an environment variable where it goes in the address.
- [ ] **Step 5: Record a row per provider in the Phase 5 research table, recommend one, and ask Eyal to choose.** If none passes, bring the design's two fallbacks instead.
- [ ] **Step 6: Commit:** `git commit -am "Phase 5: terms check for price data and the Treasury rate"`

### Task 8: Wrap up stage 1

**Files:**
- Modify: `CLAUDE.md`, `ROADMAP.md`

- [ ] **Step 1: CLAUDE.md:** add the `src/ai/` layout in one line per file; `npm test`, and why tested files avoid `server-only`; and `npm run ai:sample`.
- [ ] **Step 2: ROADMAP:** check off 5.3, with the four cases' costs, the check results and Eyal's approval. Update Current status (next: 5.4, and the provider choice if still open). Add a session log entry.
- [ ] **Step 3: Run `npm test`, `npm run lint` and `NODE_USE_ENV_PROXY=1 npm run build`.** Expected: all pass.
- [ ] **Step 4: Commit and push,** then ask Eyal whether to merge.

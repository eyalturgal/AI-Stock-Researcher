# The Collector (5.4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GitHub job, with no AI, that saves the company's filings (with their document texts), the peers' news filings and the newsroom items into the database, catches up after missed runs, records each run, and raises an alarm when it fails or quietly stops.

**Architecture:** The collecting logic (`src/collect/`) is handed a fetcher and a store, so it runs the same under Node on GitHub and, later, inside the site; tests give it stand-ins. Database queries move into a file that takes the connection as an argument (`src/db/queries.ts`), which the site's server-only store and the collector script both use. A GitHub workflow runs `npm run collect` hourly on paper; the News tab shows when the history was last collected, and the live-site check fails when that is more than 36 hours ago.

**Tech Stack:** Node 22 (runs TypeScript directly), Next.js 16 App Router, Drizzle ORM with Postgres (Neon; a local Postgres 16 in Claude's workspace), `node:test`, GitHub Actions, bash.

**Spec:** `docs/superpowers/specs/2026-12-10-collector-design.md` (approved by Eyal, 2026-12-10). Background: `docs/superpowers/specs/2026-12-09-ai-research-design.md`, "Data".

## Global Constraints

- Only `src/config/stock.ts` names a ticker or company. The collector reads it; tests use made-up companies and the CIK `9999999999`.
- Code that Node runs directly (tests, `scripts/*.mjs`, `src/collect/*`, `src/db/queries.ts`, `src/lib/filing-details.ts`) never imports `server-only` or an `@/` path: relative imports ending in `.ts`, `import type` for types, no enums. Files the site uses to read secrets or the database keep `import "server-only"`.
- Logs and issue bodies hold counts and our own error messages only: never a secret, the `SEC_USER_AGENT` value, or any document text. The repository and its logs are public.
- The SEC: one request at a time, at least 250 ms apart, header `User-Agent` set from `SEC_USER_AGENT`.
- The database stays optional for the site: a stopped or failing collector never breaks a page.
- Windows: the company's filings back to 365 days, the peers' news filings back to 90 days, counted from the run's date in UTC.
- Insider forms (`3`, `4`, `5`, `144` and their `/A` amendments) are saved as filings, without reading their documents.
- Stale alarm: more than 36 hours since the last successful run.
- Workflow: cron `41 * * * *` plus a Run button; one run at a time; 10-minute limit; failure opens or comments on an issue titled `Collector failed`.
- A table change: edit `src/db/schema.ts`, run `npm run db:generate`, commit the new SQL file in `drizzle/`.
- Before every commit: `npm test`, `npm run lint`, `NODE_USE_ENV_PROXY=1 npm run build`, all passing. If the practice database is down: `pg_ctlcluster 16 main start`.
- In Claude's workspace, commands that reach the internet start with `NODE_USE_ENV_PROXY=1`. Database tests run only with `TEST_DATABASE_URL` set (in the workspace: `TEST_DATABASE_URL="$DATABASE_URL"`, the practice database), and are skipped otherwise, so they never touch Neon by accident.
- Before writing Next.js code (Task 8), read the matching guide in `node_modules/next/dist/docs/` (AGENTS.md).
- No em dashes in any text shown on the site. Comments in plain language, as in the rest of the code.
- Every visual change is checked in both themes.
- Commit messages end with the session's attribution lines.

## Review Focus

1. The newsroom feed answers with something that is not a feed (an error page with status 200): the run must not count that as success, or the history quietly stops growing. Test in Task 5.
2. A run is stopped by the 10-minute limit after it started: its unfinished record must not count as "last collected". Test in Task 1.
3. A document cut off at the size cap in the middle of a tag: reading it must not fail. Test in Task 3.
4. Two runs at once (the Run button during a scheduled run), or the same filing seen twice: nothing is saved twice. Test in Task 1; the workflow's one-run-at-a-time rule in Task 7.
5. The workflow runs before Eyal has added the secrets: it must stop with a note, not fail and open an issue every hour. Check in Task 7.

---

### Task 1: The new tables and queries outside the website

**Files:**
- Create: `src/collect/types.ts`
- Modify: `src/db/schema.ts` (add three tables)
- Create: `drizzle/0001_*.sql` (written by `npm run db:generate`)
- Create: `src/db/queries.ts`
- Modify: `src/db/store.ts` (its four functions keep their signatures and call `queries.ts`)
- Test: `src/db/queries.test.ts`

**Interfaces:**
- Produces, `src/collect/types.ts`:
  - `FilingRow = { accession: string; cik: string; form: string; title: string; filedOn: string /* YYYY-MM-DD */; url: string; primaryDocument: string }`
  - `DocumentText = { url: string; title: string; kind: "primary" | "exhibit"; text: string; truncated: boolean }`
  - `CollectCounts = { companyFilings: number; documents: number; peerFilings: number; peerDetails: number; announcements: number; failures: number }`
- Produces, `src/db/schema.ts`:
  - `filings`: `accession` text primary key; `cik` text; `form` text; `title` text; `filedOn` date (string mode); `url` text; `primaryDocument` text; `textReadAt` timestamptz, nullable; `firstSeenAt` timestamptz, default now; index `filings_by_company_and_date` on (`cik`, `filedOn`).
  - `documentTexts` (table `document_texts`): `url` text primary key; `accession` text; `title` text; `kind` text; `text` text; `truncated` boolean; `readAt` timestamptz, default now; index `document_texts_by_filing` on `accession`.
  - `collectorRuns` (table `collector_runs`): `id` integer identity primary key; `startedAt` timestamptz; `finishedAt` timestamptz, nullable; `ok` boolean, default false; `counts` jsonb typed `CollectCounts`, nullable; `error` text, nullable.
- Produces, `src/db/queries.ts` (each throws on a database error; the callers decide):
  - `type Database = NodePgDatabase<typeof schema>`
  - `selectFilingDetails(db, accession: string): Promise<FilingDetails | null>`
  - `insertFilingDetails(db, accession: string, cik: string, details: FilingDetails): Promise<void>` (keeps the first copy)
  - `upsertAnnouncements(db, cik: string, items: Announcement[]): Promise<void>`
  - `selectAnnouncements(db, cik: string, limit: number): Promise<Announcement[]>`
  - `knownAccessions(db, cik: string): Promise<Set<string>>`
  - `insertFilings(db, rows: FilingRow[]): Promise<number>` (number actually inserted; an existing accession is left alone)
  - `filingsAwaitingText(db, cik: string, since: string, skipForms: ReadonlySet<string>): Promise<FilingRow[]>` (no `textReadAt`, `filedOn >= since`, form not in `skipForms`, newest first)
  - `saveDocumentTexts(db, accession: string, docs: DocumentText[]): Promise<void>` (in one transaction: insert the texts, keeping existing ones, and set the filing's `textReadAt`)
  - `startRun(db, startedAt: Date): Promise<number>`
  - `finishRun(db, id: number, outcome: { finishedAt: Date; ok: boolean; counts: CollectCounts; error: string | null }): Promise<void>`
  - `lastSuccessfulRun(db): Promise<Date | null>` (the `finishedAt` of the latest run with `ok` true)

- [ ] **Step 1: Write the failing tests** in `src/db/queries.test.ts`. Each test is skipped without `TEST_DATABASE_URL` (`{ skip: !process.env.TEST_DATABASE_URL && "set TEST_DATABASE_URL to the practice database" }`). Rows for CIK `9999999999` are deleted before each test and after all; the test run records are deleted by id; the pool is closed in `after`.
  - `"insertFilings saves each filing once and says how many were new"`: two rows give `2`; the same two plus a new one give `1`; `knownAccessions` then holds 3.
  - `"filingsAwaitingText lists unread filings in the window, newest first, without the skipped forms"`: rows filed 2026-12-01 (8-K), 2026-11-20 (10-Q), 2026-11-25 (form 4), 2025-01-01 (8-K); since `2026-11-01` with skip `{"4"}` gives the 8-K then the 10-Q.
  - `"saveDocumentTexts stores the texts and marks the filing read"`: afterwards the filing is no longer awaiting text, and saving the same texts again does not throw.
  - `"lastSuccessfulRun ignores failed and unfinished runs"`: a finished ok run at T1, a failed run at T2 > T1, and a started run never finished give T1.
  - `"upsertAnnouncements updates a changed title"`: the same URL saved twice with a new title reads back with the new title (moved code still works).

- [ ] **Step 2: Run them and watch them fail.** Run: `TEST_DATABASE_URL="$DATABASE_URL" npm test`. Expected: the five new tests fail (missing module). Plain `npm test` shows them skipped.

- [ ] **Step 3: Add the types and the three tables,** then run `npm run db:generate` and `npm run db:migrate`. Expected: one new SQL file in `drizzle/`, and "Database tables are up to date."

- [ ] **Step 4: Write `src/db/queries.ts`** with the signatures above, moving the bodies of `store.ts`'s four functions into it. Then make `store.ts` call them: same exports, same `if (!db)` and catch-and-log behaviour.

- [ ] **Step 5: Run the tests.** Run: `TEST_DATABASE_URL="$DATABASE_URL" npm test`. Expected: all pass. Then `npm run lint` and `NODE_USE_ENV_PROXY=1 npm run build`. Expected: pass, and the News pages build with no new database errors.

- [ ] **Step 6: Commit** `src/collect/types.ts src/db drizzle`: "Collector: tables for filings, document texts and runs; queries outside the website".

### Task 2: One reader for what is inside a filing

**Files:**
- Create: `src/lib/filing-details.ts`
- Modify: `src/lib/sec.ts` (`getFilingDetails` calls it)
- Test: `src/lib/filing-details.test.ts`

**Interfaces:**
- Consumes: `parseAttachmentTable`, `titleFromAttachment`, `subjectFromForeignReport`, `UNTITLED_ATTACHMENT`, `FilingDetails` (`src/lib/documents.ts`); `filingFolder` (`src/lib/filings.ts`).
- Produces: `readFilingDetails(filing: { cik: string; id: string; primaryDocument: string; titleFromDocument: boolean }, readText: (url: string, maxBytes: number) => Promise<string>): Promise<FilingDetails>`. Moves the logic now inside `getFilingDetails` unchanged: index page read up to 200,000 bytes, at most 2 attachments, each head read up to 32,000 bytes, the primary document's head up to 48,000 bytes for the subject, and the same fallback to the first attachment's title. It throws when a read fails.

- [ ] **Step 1: Write the failing tests.** `readText` is a stand-in that answers from a map of URL to HTML and records every request. The index fixture is a `<table class="tableFile" summary="Document Format Files">` with rows `<td>n</td><td>description</td><td>file.htm</td><td>EX-99.n</td><td>size</td>`.
  - `"an event notice keeps the titles of its first two attachments"`: three EX-99 rows give `attachments.length === 2`, with titles from their heads, and `subject` is `null`.
  - `"a foreign report's subject comes from the line after the signer's title"`: a primary head with `/s/ Jane Doe`, `Jane Doe`, `Chief Financial Officer`, `Results of the third quarter` gives `subject === "Results of the third quarter"`.
  - `"a foreign report without a readable subject falls back to its first attachment's title"`.

- [ ] **Step 2: Run and watch them fail** (`npm test`). Expected: missing module.

- [ ] **Step 3: Write `readFilingDetails`,** and change `getFilingDetails` to call it with its own `secFetchText`, keeping its database lookup, caching and catch.

- [ ] **Step 4: Run** `npm test`, `npm run lint`, `NODE_USE_ENV_PROXY=1 npm run build`. Expected: pass. Then check that nothing on the page changed: before Step 3, start the site from the previous commit and save `curl -s localhost:3000/news/industry` as text; after, do the same and compare. Expected: the same peer filings, attachment titles and 6-K subjects.

- [ ] **Step 5: Commit**: "One reader for what is inside a filing, shared by the site and the collector".

### Task 3: The text of the company's documents

**Files:**
- Create: `src/collect/texts.ts`
- Test: `src/collect/texts.test.ts`

**Interfaces:**
- Consumes: `FilingRow`, `DocumentText` (Task 1); `htmlToLines`, `parseAttachmentTable`, `titleFromAttachment`, `UNTITLED_ATTACHMENT` (`src/lib/documents.ts`); `filingFolder` (`src/lib/filings.ts`).
- Produces:
  - `INSIDER_FORMS: ReadonlySet<string>` = `3, 4, 5, 144, 3/A, 4/A, 5/A, 144/A`
  - `MAX_DOCUMENT_BYTES = 2_000_000`
  - `readFilingTexts(filing: FilingRow, readText: (url: string, maxBytes: number) => Promise<string>): Promise<DocumentText[]>`. Reads the filing's index page, then the primary document and every EX-99 attachment that is an HTML file (`.htm` or `.html`), each up to `MAX_DOCUMENT_BYTES`. The text is `htmlToLines(html).join("\n")`. Titles: the primary document takes `filing.title`; an exhibit takes `titleFromAttachment(html) ?? UNTITLED_ATTACHMENT`. `truncated` is true when the read reached `MAX_DOCUMENT_BYTES`. A document listed twice is read once. It throws when a read fails.

- [ ] **Step 1: Write the failing tests:**
  - `"the main document and its exhibits 99 are read as text"`: gives 2 texts, kinds `primary` and `exhibit`, the exhibit's title from its first line, and the text holding a sentence from the fixture.
  - `"a PDF exhibit is not read"`: the stand-in throws if asked for a `.pdf`, and the result has only the HTML documents.
  - `"a document cut at the size cap, even inside a tag, is read and marked truncated"` (Review Focus 3): the stand-in returns exactly `MAX_DOCUMENT_BYTES` characters ending in `<p class="x`; gives `truncated: true` and no throw.
  - `"insider forms are in the skip list"`: `INSIDER_FORMS.has("4")` and `.has("4/A")` are true, `.has("8-K")` is false.

- [ ] **Step 2: Run and watch them fail.** Run: `npm test`. Expected: missing module.

- [ ] **Step 3: Write `src/collect/texts.ts`.**

- [ ] **Step 4: Run** `npm test` and `npm run lint`. Expected: pass.

- [ ] **Step 5: Commit**: "Collector: read the text of the company's documents".

### Task 4: The fetcher

**Files:**
- Create: `src/collect/fetcher.ts`
- Test: `src/collect/fetcher.test.ts`

**Interfaces:**
- Produces:
  - `type Fetcher = { json<T>(url: string): Promise<T>; text(url: string, maxBytes: number): Promise<string>; feed(url: string): Promise<string> }`
  - `createFetcher(options: { userAgent: string; gapMs?: number /* 250 */; retryWaitMs?: number /* 5_000 */; fetchImpl?: typeof fetch; wait?: (ms: number) => Promise<void> }): Fetcher`
- Behaviour:
  - `json` and `text` are SEC requests: one at a time, each after the first waits `gapMs`, with `User-Agent: userAgent`.
  - `text` asks for a byte range and stops reading at `maxBytes`, as `secFetchText` in `src/lib/sec.ts` does.
  - `feed` uses the newsroom's own User-Agent, `AI Stock Researcher (non-commercial research site)`.
  - Every request gives up after 15 seconds. A network error, 429 or 5xx is tried once more after `retryWaitMs`, then throws `The SEC answered with status <n> for <url>` (or `The newsroom feed answered with status <n>`). The message never contains the User-Agent.

- [ ] **Step 1: Write the failing tests,** with a `fetchImpl` stand-in that records each request and a `wait` stand-in that records each pause:
  - `"SEC requests carry the User-Agent and wait their turn"`: two `json` calls send the header, with `wait(250)` before the second.
  - `"a busy answer is tried once more, then fails with a plain message"`: 503 twice rejects with `/status 503/`, after 2 requests and one `wait(5000)`; the message excludes the User-Agent.
  - `"a document is cut at maxBytes"`: a body of 10,000 characters read with `maxBytes` 4,000 gives 4,000 characters.
  - `"the feed is read with the newsroom's User-Agent"`.

- [ ] **Step 2: Run and watch them fail.** Run: `npm test`. Expected: missing module.

- [ ] **Step 3: Write `src/collect/fetcher.ts`.**

- [ ] **Step 4: Run** `npm test` and `npm run lint`. Expected: pass.

- [ ] **Step 5: Commit**: "Collector: a paced fetcher for the SEC and the feed".

### Task 5: One collection

**Files:**
- Create: `src/collect/collect.ts`
- Create: `src/db/collect-store.ts`
- Test: `src/collect/collect.test.ts`

**Interfaces:**
- Consumes: `Fetcher` (Task 4); `readFilingTexts`, `INSIDER_FORMS` (Task 3); `readFilingDetails` (Task 2); the queries and types (Task 1); `buildFilings`, `filingFolder`, `SecSubmissions` (`src/lib/filings.ts`); `parseNewsroomFeed`, `Announcement` (`src/lib/feed.ts`).
- Produces, `src/collect/collect.ts`:
  - `COMPANY_DAYS = 365`, `PEER_DAYS = 90`
  - `type CollectStore = { knownAccessions(cik: string): Promise<Set<string>>; insertFilings(rows: FilingRow[]): Promise<number>; filingsAwaitingText(cik: string, since: string, skipForms: ReadonlySet<string>): Promise<FilingRow[]>; saveDocumentTexts(accession: string, docs: DocumentText[]): Promise<void>; hasFilingDetails(accession: string): Promise<boolean>; insertFilingDetails(accession: string, cik: string, details: FilingDetails): Promise<void>; upsertAnnouncements(cik: string, items: Announcement[]): Promise<void> }`
  - `type CollectConfig = { company: { cik: string; feedUrl: string }; peers: readonly { cik: string; name: string }[] }`
  - `collect(deps: { fetcher: Fetcher; store: CollectStore; now: Date }, config: CollectConfig): Promise<{ counts: CollectCounts; errors: string[] }>`
- Produces, `src/db/collect-store.ts`: `createCollectStore(db: Database): CollectStore`, one line per method over `queries.ts`.
- Behaviour, in order, each part in its own try so one failure does not stop the others (a failure adds a plain message to `errors` and 1 to `failures`):
  1. **Company:** read `https://data.sec.gov/submissions/CIK<cik>.json`. Save the filings with `filingDate` in the last `COMPANY_DAYS` that are not yet known. Title: the `buildFilings` title when it knows the form, otherwise the form code. URL: `filingFolder(cik, accession)/primaryDocument`. Then for each of `filingsAwaitingText(cik, since, INSIDER_FORMS)`: `readFilingTexts`, then `saveDocumentTexts`. A failed filing is left unread, so the next run tries again.
  2. **Peers:** for each peer, `buildFilings(submissions, cik, 200, { newsOnly: true })` filed in the last `PEER_DAYS`. Save the new ones. For new ones with `hasAttachments` or `titleFromDocument` and no stored details: `readFilingDetails`, then `insertFilingDetails`.
  3. **Newsroom** (when `feedUrl` is set): `parseNewsroomFeed(xml, 100)`, then `upsertAnnouncements`. Zero items counts as a failure, "The newsroom feed had no items" (Review Focus 1).
  - `counts.documents` is the number of texts saved; `counts.announcements` is the number of items in the feed.

- [ ] **Step 1: Write the failing tests,** with an in-memory `CollectStore` and a stand-in `Fetcher` answering from fixtures. The fixtures: the company's submissions with an 8-K (with one EX-99), a 10-Q, a form 4 and an 8-K older than 365 days; a peer with an 8-K (item 2.02) and a 6-K inside 90 days and one older 6-K; a feed with 3 items; `now` 2026-12-10.
  - `"a first run saves the year's company filings, the peers' recent news filings and the feed"`: `companyFilings 3, documents 3, peerFilings 2, peerDetails 2, announcements 3, failures 0`.
  - `"a second run with nothing new saves nothing and reads no document again"`: all counts 0 except `announcements 3`; the fetcher's `text` saw only no document URLs.
  - `"insider forms are saved without reading their documents"`.
  - `"a peer's foreign report keeps its subject"`: the stored details for the 6-K have the subject from its cover page.
  - `"one failing source does not stop the others"`: the peer's submissions throw; the company and feed are still saved, with `failures 1` and one error naming the peer's CIK.
  - `"a filing whose text could not be read is read on the next run"`.
  - `"a feed with no items is a failure"` (Review Focus 1): an HTML page as the feed gives `failures 1` and the error text.

- [ ] **Step 2: Run and watch them fail.** Run: `npm test`. Expected: missing module.

- [ ] **Step 3: Write `collect.ts` and `collect-store.ts`.**

- [ ] **Step 4: Run** `npm test` and `npm run lint`. Expected: pass.

- [ ] **Step 5: Commit**: "Collector: one collection that catches up and never saves twice".

### Task 6: The collector script

**Files:**
- Create: `scripts/collect.mjs`
- Modify: `package.json` (add `"collect": "node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/collect.mjs"`)

**Interfaces:**
- Consumes: `collect`, `CollectConfig` (Task 5); `createCollectStore` (Task 5); `createFetcher` (Task 4); `startRun`, `finishRun` (Task 1); `stockConfig` (`src/config/stock.ts`).
- Behaviour:
  - Loads `.env.local` if present. Without `DATABASE_URL` or `SEC_USER_AGENT` it prints which setting is missing, never a value, and exits 1.
  - Checks the tables exist. On Postgres error `42P01` it prints "The collector's tables are missing. The next Vercel build creates them (or run npm run db:migrate)." and exits 1.
  - Records the run start, runs `collect`, and records the finish, with `ok` = no errors and `error` = the errors joined by newlines.
  - Prints one line per count, then each error, and exits 1 if there was any error. Always closes the pool.

- [ ] **Step 1: Write the script and the npm command.**

- [ ] **Step 2: Run it against the practice database.** Run: `NODE_USE_ENV_PROXY=1 npm run collect`. Expected: `companyFilings`, `documents`, `peerFilings` and `peerDetails` above 0, `announcements` about 20, `failures 0`, exit 0. Check: `psql "$DATABASE_URL" -Atc "select ok, counts->>'documents' from collector_runs order by id desc limit 1"` gives `t|<n>`.

- [ ] **Step 3: Run it again.** Expected: every count 0 except `announcements`, exit 0, in a few seconds.

- [ ] **Step 4: Check the logs stay clean.** Run: `NODE_USE_ENV_PROXY=1 npm run collect 2>&1 | grep -c -F "$SEC_USER_AGENT"`. Expected: `0`. Then run with `SEC_USER_AGENT=` set empty: expect the missing-setting message and exit 1.

- [ ] **Step 5: Commit** `scripts/collect.mjs package.json`: "Collector: npm run collect".

### Task 7: The GitHub workflow

**Files:**
- Create: `.github/workflows/collector.yml`

**Interfaces:**
- Consumes: `npm run collect` (Task 6); the issue step pattern of `.github/workflows/live-check.yml`.
- Contents:
  - Header comments in plain language for Eyal: what it does, the schedule reality (hourly on paper, a few times a day in practice), the two secrets, the 60-day rule.
  - `on: schedule: cron "41 * * * *"` and `workflow_dispatch`.
  - `permissions: contents: read, issues: write`.
  - `concurrency: { group: collector, cancel-in-progress: false }`.
  - Job `timeout-minutes: 10`, on `ubuntu-latest`.
  - Steps:
    1. `actions/checkout@v6`.
    2. **"Check the secrets"** (Review Focus 5): sets output `ready` to `true` only when both `DATABASE_URL` and `SEC_USER_AGENT` are non-empty; otherwise prints "The collector is waiting for its two repository secrets" and the job ends green.
    3. `actions/setup-node`, at its current major version (check `gh api repos/actions/setup-node/releases/latest`), with `node-version: 22` and `cache: npm`, when ready.
    4. `npm ci`, when ready.
    5. `npm run collect | tee collect-result.txt` with the two secrets as env, when ready. Use `set -o pipefail` so a failure is not hidden by `tee`.
    6. On failure: open or comment on the `Collector failed` issue, with `collect-result.txt` and the run's address, as the live check does.

- [ ] **Step 1: Write the workflow.**

- [ ] **Step 2: Check it parses.** Run: `python3 -c "import yaml; d=yaml.safe_load(open('.github/workflows/collector.yml')); print(sorted(d[True].keys()), d['concurrency'])"`. Expected: `['schedule', 'workflow_dispatch']` and the concurrency group. (YAML reads the key `on` as `True`.)

- [ ] **Step 3: Commit**: "Collector: the GitHub workflow". The real runs are checked in Task 9.

### Task 8: "Last collected" on the News tab, and the live check's alarm

**Files:**
- Create: `src/lib/time-ago.ts`, test `src/lib/time-ago.test.ts`
- Modify: `src/db/store.ts` (add `loadLastCollected`)
- Create: `src/lib/collected.ts`
- Create: `src/components/CollectedLine.tsx` (client), `src/components/LastCollected.tsx` (server)
- Modify: `src/components/NewsSections.tsx` (`AnnouncementsSection`)
- Create: `scripts/check-collected.sh`
- Modify: `scripts/check-live.sh` (call it inside `check_once`)

**Interfaces:**
- Consumes: `lastSuccessfulRun` (Task 1).
- Produces:
  - `timeAgo(from: Date, now: Date): string`: under a minute gives `"less than a minute ago"`; under 60 minutes `"N minutes ago"` (`"1 minute ago"`); under 48 hours `"N hours ago"` (`"1 hour ago"`); otherwise `"N days ago"`.
  - `loadLastCollected(): Promise<Date | null>` (server-only; `null` without a database or on error).
  - `getLastCollected(): Promise<string | null>` in `src/lib/collected.ts`: ISO time, `"use cache"`, refreshed like the other sources (stale 300, revalidate 900, expire 86,400).
  - `<CollectedLine collectedAt={iso} />`: a `<p data-collected-at={iso}>` reading "Newsroom history last collected" plus `timeAgo`, worked out in the browser after the page loads, because the page itself can be cached for 15 minutes. Small and faint (the `text-ink-faint` token).
  - `<LastCollected />`: renders `CollectedLine`, or nothing when there is no time. `AnnouncementsSection` shows it under the list, inside its own `Suspense`.
  - `scripts/check-collected.sh <site>`: reads `/news/announcements`, finds `data-collected-at="…"`, and prints `FAIL the newsroom history was last collected N hours ago (the collector may have stopped)` with exit 1 when more than `COLLECTED_MAX_HOURS` (default 36). With no time on the page it prints `NOTE no collection time on /news/announcements (no collector run yet, or no database)` and exits 0. It sends the bypass header like `check-live.sh`.

- [ ] **Step 1: Write the failing `timeAgo` tests**: `(0 s) "less than a minute ago"`, `(61 s) "1 minute ago"`, `(59 min) "59 minutes ago"`, `(60 min) "1 hour ago"`, `(36 h) "36 hours ago"`, `(49 h) "2 days ago"`.

- [ ] **Step 2: Run and watch them fail.** Run: `npm test`. Expected: missing module.

- [ ] **Step 3: Read the Next.js guide on caching** in `node_modules/next/dist/docs/` (as `sec.ts` uses `"use cache"` and `cacheLife`). Then write `time-ago.ts`, `loadLastCollected`, `collected.ts` and the two components, and add the line to `AnnouncementsSection`.

- [ ] **Step 4: Run** `npm test`, `npm run lint`, `NODE_USE_ENV_PROXY=1 npm run build`. Expected: pass.

- [ ] **Step 5: Look at it.** Start the site (`npm run start`). Screenshot `/news/announcements` in light and dark, with the line visible after about 2 seconds. Expected: one faint line under the announcements, reading "Newsroom history last collected N minutes ago", and nothing boxed.

- [ ] **Step 6: Write `scripts/check-collected.sh`, call it from `check_once` in `check-live.sh`,** and add a line to `check-live.sh`'s header comment.

- [ ] **Step 7: Test the alarm locally.**
  - `bash scripts/check-collected.sh http://localhost:3000`. Expected: exit 0, no FAIL.
  - Then `psql "$DATABASE_URL" -c "update collector_runs set finished_at = now() - interval '40 hours'"`, rebuild, restart, and run it again. Expected: the FAIL line about 40 hours, exit 1.
  - Then `NODE_USE_ENV_PROXY=1 npm run collect`, rebuild, restart, and run it again. Expected: exit 0.

- [ ] **Step 8: Commit**: "News tab shows when the history was last collected; the live check alarms after 36 hours".

### Task 9: Docs, then switching it on

**Files:**
- Modify: `CLAUDE.md` (a Collector bullet under Tech stack: what it saves, `src/collect/`, `src/db/queries.ts`, `npm run collect`, the workflow and its two secrets, the issue, the News tab line and the 36-hour alarm)
- Modify: `ROADMAP.md` (5.4: replace "about every 30 minutes" with the design's schedule, link the design and this plan, add a sub-step per switch-on step; 5.5: add the sub-step "run `collect()` once from the site right before a piece is written, with the site's own fetcher and store" from the design; Current status; session log)

- [ ] **Step 1: Update CLAUDE.md and ROADMAP.md,** then run `npm test`, `npm run lint` and `NODE_USE_ENV_PROXY=1 npm run build`. Expected: pass. Commit, and push the branch.

- [ ] **Step 2: Confirm the secrets exist.** Run: `gh api repos/eyalturgal/AI-Stock-Researcher/actions/secrets --jq '[.secrets[].name]'`. Expected: the list includes `DATABASE_URL` and `SEC_USER_AGENT` (names only; values are never readable). If not, ask Eyal and wait.

- [ ] **Step 3: Ask Eyal to approve merging into main,** then merge, push, and wait for Vercel's status on the merge commit. Expected: success. The build log's "Database tables are up to date." means the new tables exist on Neon.

- [ ] **Step 4: First run.** Run: `gh api -X POST repos/eyalturgal/AI-Stock-Researcher/actions/workflows/collector.yml/dispatches -f ref=main`, then wait for the run. Expected: success, and a log showing counts above 0 and `failures 0`. Read the log for anything that should not be public.

- [ ] **Step 5: Live check.** Run: `gh api -X POST repos/eyalturgal/AI-Stock-Researcher/actions/workflows/live-check.yml/dispatches -f ref=main`. Expected: success, with no "no collection time" note.

- [ ] **Step 6: Watch the schedule.** Over the next day, list the scheduled runs (`gh api "repos/eyalturgal/AI-Stock-Researcher/actions/workflows/collector.yml/runs?event=schedule"`). Expected: at least one scheduled run, successful, with no "Collector failed" issue open. Then check off 5.4 in ROADMAP.md, commit and push.

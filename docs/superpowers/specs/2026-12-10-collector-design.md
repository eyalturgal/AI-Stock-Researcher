# The collector (ROADMAP 5.4): design

Written 2026-12-10 from the conversation with Eyal. Direction approved by Eyal on 2026-12-10 ("looks right, write up the design"); this document approved by Eyal on 2026-12-10, after a builder check. Builds on the AI research design (`docs/superpowers/specs/2026-12-09-ai-research-design.md`, "Data").

## What it is, and why

A job that runs by itself on GitHub, with no AI, and saves into the site's database:

- the tracked company's filings at the SEC, with the text of their documents (press releases, 8-K reports, quarterly reports);
- the peers' filings (title, date, link);
- the items in the company's newsroom feed.

**Why:** the AI pieces (5.5 and 5.6) need to look back over days: "everything new since the last brief", the last quarter's release, the filings of the week. Today nothing keeps that history reliably:

- the newsroom feed only holds its latest 20 items, and the site saves them only when it rebuilds a page, so a quiet week leaves gaps;
- filing texts are fetched live each time, from scratch.

With the collector, the history builds up whether or not anyone opens the site, and the AI reads official material from the database. Later (5.7) the same job stores daily prices, so price history builds up too.

## Goals

- History builds up without anyone visiting the site.
- Each run catches up on everything it missed, so a late or skipped run loses nothing.
- Nothing is saved twice; a filing's documents are read from the SEC once.
- Right before an AI piece is written, the same collecting step runs once, so the AI never reads stale tables.
- When a run fails, Eyal hears about it (a GitHub issue, which emails him), like the live-site check.
- When runs quietly stop, Eyal finds out too: the News tab shows how long ago the history was last collected, and the live-site check opens an issue when that is more than 36 hours ago (Eyal's choice, 2026-12-10).

## Non-goals (for 5.4)

- Prices and the Treasury rate: they join the collector in 5.7.
- Any AI, and any change to what the pages show, apart from the one "last collected" line on the News tab. The News tab keeps reading the SEC live; it simply finds a fuller newsroom history in the database.
- Real time. A few runs a day is enough, because the step also runs right before each AI piece.

## Anti-goals (failure even if it works)

- A secret, an email address or any document text in the job's logs. The repository is public, so the logs are too. Logs show counts only.
- Going over the SEC's limit of 10 requests a second, or calling it without the User-Agent it requires.
- The site depending on the collector to show a page. The database stays optional: if the collector stops, the site still works from its live sources, as today.
- Using up Neon's free plan.

## Constraints (facts, checked 2026-12-09 and 2026-12-10)

- **GitHub does not keep schedules.** The live-site check is set for every 3 hours; over two weeks GitHub ran it every 6 to 26 hours, about every 10 on average. GitHub also turns scheduled jobs off after 60 days without activity in the repository.
- **The SEC** allows 10 requests a second and requires a User-Agent with a contact email. Our scripts wait 250 ms between requests. The email is never written in code or docs: the job reads `SEC_USER_AGENT` from a GitHub secret.
- **The database code only runs inside the website.** `src/db/index.ts`, `src/db/store.ts`, `src/lib/sec.ts` and `src/lib/newsroom.ts` start with `import "server-only"`, which stops any other program from loading them. The parsing code the job needs (`src/lib/documents.ts`, `src/lib/filings.ts`, `src/lib/feed.ts`) has no such line, and the sample runner (`scripts/ai-sample.mjs`) already uses it.
- **Neon's free plan:** 100 compute-hours a month per project, the database sleeps after 5 minutes idle, 1 GB of storage. If the compute-hours run out, the database is suspended until the next month (the site then falls back to its live sources). Each run wakes the database for about 6 minutes at the smallest size, about 0.025 compute-hours: 24 runs a day would use about 18 of the 100. The documents add a few MB a year.
- **Table changes** are applied at the start of each Vercel build (`scripts/migrate.mjs`), from SQL files written by `npm run db:generate`.

## Approaches considered

| | How | For | Against |
|---|---|---|---|
| **A. GitHub job on a schedule, catching up each run, plus one run right before each AI piece (picked)** | A workflow like the live check, scheduled hourly, with a Run button | Free; independent of the site; the same place later AI jobs that read pages will run; catch-up makes GitHub's lateness harmless | Needs two GitHub secrets from Eyal; GitHub runs it a few times a day, not hourly |
| B. Vercel's scheduled jobs calling a page on the site | A protected address on the site that the schedule calls | Uses the site's own database connection and code | Once a day only on the free plan; a page that writes to the database must be locked down; the site is private, which complicates the call |
| C. No schedule: collect only when a page is built or a piece is written | Today's approach, extended | Nothing new to run | Gaps whenever nothing happens for a week: exactly the problem |

Eyal picked A on 2026-12-10. The roadmap's "about every 30 minutes" is replaced by "hourly on paper, a few times a day in practice, plus a run right before each AI piece".

## The design

### What each run does
1. **The company's filings.** Read its filing list from the SEC. For each filing not yet in the database, save its details: number, form, date, title, link. For filings other than insider forms (3, 4, 5, 144), also read the filing's attachment list and save the text of its HTML documents: the main document and its exhibits 99 (press releases, CFO commentary). PDFs and images are saved as links only. A filing never changes once published, so its documents are read once.
2. **The peers' filings.** For each peer in `src/config/stock.ts`, save the details of the filings the News tab shows (`buildFilings` in `src/lib/filings.ts`, news filings only) that are not yet in the database. *(My call, after the builder check:)* The generic labels are not enough on their own: every foreign report (6-K) gets the same title, "Report filed with the SEC", and TSMC and ASML file all their news that way. So, as the News tab already does, the collector reads each new peer 6-K's subject and each new peer 8-K's attachment titles, and saves them in the existing `filing_details` table, in the form the News tab stores them (`getFilingDetails` and `subjectFromForeignReport` in `src/lib/sec.ts` and `src/lib/documents.ts`). The News tab then finds them already read and asks the SEC less; what it shows does not change. That costs 2 to 4 more SEC requests per new peer filing. No document text for peers.
3. **The newsroom feed.** Save its items in the existing `announcements` table (the same function the site uses).
4. **A record of the run:** when it started and ended, what it added, and any error.

The first run goes back one year for the company (so the last four quarterly releases are there) and 90 days for the peers. Every later run adds only what is new.

### When it runs
- A GitHub workflow, `.github/workflows/collector.yml`, scheduled hourly at an odd minute (GitHub is busiest on the hour), plus a Run button (Actions tab).
- Only one run at a time; a run stops after 10 minutes.
- In 5.5, the same collecting step runs once from the site right before an AI piece is written.

### When it fails
The job ends with an error, and a later step opens a "Collector failed" issue, or adds to the open one, exactly as the live-site check does. GitHub emails Eyal. The issue holds the error message only.

### When it stops quietly (Eyal's choice, 2026-12-10)
A run that never happens raises no error: GitHub can run very late (gaps of up to 26 hours so far), and it turns scheduled jobs off after 60 days without activity in the repository. Filings can be caught up later (the SEC keeps a year), but newsroom items beyond the feed's latest 20 are lost for good, a risk on big event days. So:

- **The News tab shows one line** with the newsroom section, such as "Newsroom history last collected 3 hours ago", from the latest successful run in the run records. Pages are cached for up to 15 minutes, so the "how long ago" is worked out when the page is shown, not when it was built. Without a database, or before the first run, the line is left out. It is checked in both themes.
- **The live-site check reads that time** from the News page (a machine-readable copy of it in the page) and fails when it is more than 36 hours old, which opens its usual issue. 36 hours sits above the longest gap GitHub has left so far (26 hours).
- The live check runs on GitHub's schedule too, so a 60-day switch-off stops both; the line on the News tab still shows it. While Eyal works on the site, the repository is never that quiet.

### Where the code lives
- `src/collect/`: the collecting logic. It is handed what it needs (a way to fetch from the SEC and the feed, and a way to save) instead of loading the website's modules, so tests can run it with stand-ins and no network, as with the writer (`src/ai/write.ts`).
- `src/db/store.ts` splits the same way the writer and its client did: the saving logic takes the database connection as an argument and can be tested; a thin server-only layer hands it the website's connection.
- `scripts/collect.mjs`, run with `npm run collect`, connects to the database named in `DATABASE_URL` and runs one collection. GitHub runs it; in Claude's workspace it runs against the practice database.
- New tables in `src/db/schema.ts`, with their SQL file from `npm run db:generate`: one for filings, one for document texts, one for the run records.

### Secrets on GitHub
- `DATABASE_URL`: the Neon database address with its password, the same one Vercel uses.
- `SEC_USER_AGENT`: the site name and contact email the SEC requires.

Both are repository secrets: GitHub hides them in logs, and workflows started from other people's copies of the repository never receive them.

### Order of switching it on
1. The code is merged. Vercel's build creates the new tables.
2. Eyal's two secrets are on GitHub.
3. A first run from the Run button does the one-year catch-up; its log shows the counts.
4. The schedule takes over.

If the tables are missing when the job runs, it fails with a plain message, which opens the issue.

## How it works, in plain words (for Eyal)

- **A scheduled workflow** is a file in `.github/workflows/` that tells GitHub "run these commands at these times". GitHub lends a fresh computer for each run, runs the commands, and throws the computer away. The live-site check already works this way.
- **A repository secret** is a value GitHub stores locked and only hands to the workflow while it runs. Nobody can read it back, not even in the logs.
- **Catching up** means each run asks "what is on the SEC and in the feed that is not in my tables yet?" and saves just that. A run that comes 20 hours late simply finds more to save.

## Left to the builder
- Exact columns and indexes of the new tables, and a size cap for one document's text.
- The test plan: the collecting logic with stand-ins; the saving logic against the practice database when `DATABASE_URL` is set, skipped otherwise.
- Retries when the SEC or the feed answers with an error (wait and try again, then fail the run).
- How a failed document read is handled inside a run (skip it and retry next run, or fail the run).
- Whether the run records ever show on the site.
- How 5.5 calls the collecting step before writing; 5.5's own plan decides.

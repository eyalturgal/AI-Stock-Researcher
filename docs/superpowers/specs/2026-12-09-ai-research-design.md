# AI research suite: design

Date: 2026-12-09. Status: approved by Eyal on 2026-12-09.
Roadmap: Phase 5, from 5.3 (the instruction set) onward. This design replaces the separate pieces listed in 5.5 to 5.9.

## Why

Eyal wants the research on a big stock done for him, from far more data than he would gather himself, and presented objectively. The site is private: it is his own research tool, a learning project, and a portfolio piece. Cheaper is better, but spending what the work needs during development is fine.

The model to follow is a 17-page equity research report on Meta that Claude wrote for him (`META_Equity_Research_2026-06-29.pdf`, 22 sections), without its buy, hold or sell verdict.

## What gets built

All pieces are written by Claude Opus 5.5, only when Eyal asks.

- **The daily brief:** at most one a day. The overall summary of everything new, with depth and its own sections.
- **Eight weekly briefs:** each at most once a week, each going deep on one area. Together they cover what the Meta report covered.
- **The full report:** the latest of each weekly brief shown together on one page, at no extra cost. A fresh full report (all eight rewritten at once) at most once a month.

## Goals

- Objective, neutral, professional research: the facts, what they mean for the business, and how each side reads them.
- Real financial language that anyone interested can follow, the way an expert briefs someone who simply wants to understand the situation.
- Exact numbers. They come from the SEC, a market data source and the US Treasury, and our own code does the math. The AI explains numbers; it never makes them up.
- A DCF valuation, treated as a centerpiece and shown as cases.
- Costs kept down where it costs little quality, and visible for every piece.

## Non-goals (for now)

- Scheduled AI runs. Every piece is on demand. The collector (5.4) still runs on a schedule, without AI.
- Exact options and short-interest data. These appear only as reported in the news.
- The chatbot (Phase 6).
- A brief on any topic Eyal names (the old "research papers", 5.9). The eight weekly briefs cover the fixed areas. A custom topic can come later, or through the chatbot.

## Anti-goals: failures even if everything else works

- Any buy, sell or hold verdict, price target, "buy zone", entry or exit level, or execution plan. Section 19 of the Meta report has no equivalent here.
- A number that appears in no source, or that differs from its source.
- Judgment words where a fact would do: "below its 5-year median", never "cheap".
- Hype or doom, or one side presented as the answer.
- Repeating the last brief.
- AI-sounding writing, or em dashes. The site's writing rule covers the AI's text too.

## Constraints

- **Anthropic's terms** (source check, 2026-11-28): every piece shows its sources, web search results with their citations; readers are told that AI-written facts can be wrong or out of date; no personal recommendation to buy, sell or hold (Anthropic's Usage Policy treats that as high-risk).
- **Data terms:** every new source goes through the `check-data-source` skill before code calls it. Personal-use terms are fine only while Eyal is the only viewer (see the open question at the end).
- **No ticker or company name in code.** Everything comes from `src/config/stock.ts`, so every piece works for another stock (this covers 5.10).
- **Page reading** (Anthropic's web fetch tool) works from the site's server and GitHub Actions, not from Claude's workspace. Web search works everywhere.
- **Vercel's free plan** gives one server request at most 300 seconds. A daily brief took under a minute in the cost test, before page reading.
- **The API key** (`RESEARCH_AI_KEY`) lives only on the server: a Sensitive environment variable on Vercel, a repository secret on GitHub.
- **Limits live on the server,** in the database. The buttons only reflect them.
- **The site is private** (5.2), so only Eyal can press a button that spends money.
- **AI text is shown safely:** its Markdown is rendered without raw HTML, and only ordinary web links are kept (the project's rule for outside data, see `webAddress` in `src/lib/feed.ts`).

## Approaches (decided 2026-12-09)

1. **The AI looks everything up each time,** the way the Meta report was written from about 40 websites. Rejected: numbers differ by site and go stale, the AI would do the DCF math itself, and every piece reads far more text, so it costs more.
2. **A market data source feeding our own code. Picked.** Prices and price history come from a market data provider, the 10-year Treasury rate from the US Treasury, and financials from the SEC as now. Our code calculates every ratio, indicator and the DCF. The AI chooses and explains the assumptions for each case, and writes the analysis. Web search stays for news, analyst views and ownership.
3. **A paid all-in-one data service** that also covers analyst estimates, ownership and options. Kept for later, only if option 2 leaves gaps Eyal cares about.

Why option 2: the DCF is the centerpiece, so its numbers must be exact and checkable; the AI reading a clean table costs far less than reading dozens of pages; and the same data feeds the Metrics tab and Phase 7's charts (P/E over time, technicals).

## The daily brief

Covers everything new since the last daily brief (or the last 7 days if there is none).

1. Headline, and one line on what matters most
2. Tone of the news: mostly positive, mostly negative, mixed, or quiet. It describes the news and never advises.
3. What's new, with a trust label on each claim: confirmed (an official source), reported (a named outlet), rumor, or opinion (named)
4. What it means for the business (sales, margins, risks). Official filings first, then industry, then media.
5. How each side reads it: the optimist's and the skeptic's reading, each attributed, neither argued
6. Numbers in context: against last quarter and a year ago
7. Where sources disagree, and what is still unknown
8. Timeline: only for stories that run over several days
9. What to watch next: dates and deadlines
10. Sources, and the AI note

Quiet days get a short version: what little happened, and what to watch.

**Inputs:** the company's official filings and newsroom items since the last brief (from the collector's tables), the peers' filings, web search plus page reading for media coverage (direct calls, up to 5 searches, one retry if no results come back), and the last brief, so nothing repeats. Price moves come from the market data source once it exists, and as reported until then.

## The eight weekly briefs

Each opens with its key findings and ends with its data gaps, its sources and the AI note.

| Weekly brief | From the Meta report | Data in | Our code calculates | The AI writes |
|---|---|---|---|---|
| 1. Business and financials | 3 Business architecture, 4 Financial history | SEC financials and filings | Growth, margins, three fiscal years, eight quarters | How the business makes money, what drives it, what changed |
| 2. Earnings | 5 Most recent earnings | Latest release, CFO commentary, 10-Q, consensus as reported | Results against prior periods, guidance against results | What happened, what management said, what was surprising |
| 3. Valuation and price | 2 Price snapshot, 6 Valuation, 7 DCF, 13 Why the recent move, plus Eyal's explainer | Prices, SEC data, Treasury rate | Market value, returns, P/E and other multiples against own history, peers and the S&P 500; the DCF cases | Where valuation stands and why; each case's assumptions and reasoning |
| 4. Industry and sector | 8 Sector and industry | Peers' SEC data, web search | Peers' growth and margins side by side | The value chain, the cycle, competitors and customers |
| 5. Bull, bear and base cases | 14 Cases, 20 The other side's read | The other briefs' latest numbers, web search | Each case's figures, from the DCF engine | What must be true for each case, set out neutrally |
| 6. Technicals and positioning | 16 Technicals, 17 Positioning, 10 Options | Price history; short interest and options as reported | Moving averages, RSI, support and resistance levels, volume trends | The trend, described objectively, with no "buy zone" |
| 7. Ownership and analysts | 9 Ownership and insiders, 12 Analysts | SEC Form 4 and 13F, web search | Insider buying and selling totals | Who owns it, what insiders did, analyst consensus and changes as reported |
| 8. Risks and catalysts | 18 Risk register, 15 Catalyst calendar | All of the above, company calendar, web search | Upcoming dates from filings and the company calendar | Each risk with likelihood and impact (labeled as estimates), and dated events |

Weekly briefs 1, 2, 4 and 8 need only SEC data and web search, so they come first. Briefs 3 and 6 need the market data source; brief 5 draws on the DCF; brief 7 needs web search and the SEC's insider filings.

## The DCF

- **The engine is our own code,** like `src/lib/financials.ts`, tested against a worked example. It projects free cash flow for five years, discounts it at the weighted cost of capital (WACC), adds a terminal value, and turns the result into a value per share.
- **Inputs:** the SEC's financials, share count, cash and debt; the price from the market data source; the 10-year Treasury rate; beta, calculated from price history against an S&P 500 proxy; an equity risk premium (a stated assumption with its source).
- **The AI proposes each case's assumptions** (growth, margins, investment, discount rate, terminal growth) and gives the reasons and sources for each. The engine computes the result.
- **Shown as cases:** base, bear and bull, each with its assumptions and its value per share, labeled as model results.
- **A reverse DCF:** what the current price implies the company must deliver. It is the most neutral way to show what the market expects.
- **No single "fair value" headline and no probability-weighted blend.** One blended number reads like a price target.

## The shared instructions (5.3's main output)

One shared part for every piece, plus a short part for each piece, kept in a file in the code that Eyal can read and edit. Tested on real examples before use.

- **Voice:** objective, neutral, professional. Real financial terms, each explained in plain words the first time it appears.
- **Every figure traceable:** data tables come before anything read in articles. When sources differ, show both and label them.
- **Trust labels, sources, disagreements and unknowns,** as in the daily brief.
- **Quotes:** short direct quotes (a sentence at most), credited and linked. Never whole paragraphs.
- **Sensitive topics** (leadership, legal matters, scandals, rumors): only what a named source says, kept as reported until an official source confirms it.
- **Never:** a verdict, a recommendation, a price target, an entry or exit level, or advice on what an investor should do.
- **Writing:** no em dashes, plus a list of named AI-sounding patterns to avoid. Anthropic's notes on Opus 5.5 say a list of specific patterns works better than a general instruction. Drafted, then tested on real outputs.
- **Required ending:** sources, then "AI-written research, not financial advice. Facts may be wrong or out of date, so check the linked sources."
- **Model settings:** Opus 5.5 at "medium" effort to start, tuned per piece. In production, Anthropic's server-side fallback for refused requests is turned on.

## Data

| Source | What it gives | Status |
|---|---|---|
| SEC EDGAR | Financials, filings, insider trades (Form 4), the company's 13F | In use |
| Company newsroom feed | Announcements | In use |
| A market data provider | Daily prices and history for the company, its peers and an S&P 500 proxy; share data | To choose after the terms check |
| US Treasury | The 10-year Treasury rate | Terms check, then add |
| Claude's web search and page reading | News, analyst views, ownership, options and short interest as reported | Cleared 2026-11-28 |

**What the provider's terms must allow:** use on a private site by its owner; storing the data in our database; sending the data to an AI provider (some terms forbid sharing data with any third party); NVIDIA, its seven peers and an S&P 500 proxy; at least five years of daily history; free, or cheap enough to be worth it.

The collector (5.4) also stores daily prices, so history builds up in the database and pages never wait on the provider.

**Figures our code cannot calculate:**
- **Trailing multiples** (P/E, P/S, EV/EBITDA, free cash flow yield) are calculated exactly from SEC figures and the price.
- **Forward multiples** (forward P/E, PEG) need analysts' estimates. They come from the provider if its plan includes them, otherwise as reported, labeled.
- **The S&P 500's P/E** comes from the provider (an index or index fund figure) if available, otherwise as reported, labeled.
- **Foreign peers** (TSMC, ASML) report in other currencies and accounting rules. Compare their ratios (growth, margins), not their amounts, and say so.
- **The equity risk premium** for the DCF is a stated assumption. If it comes from a published estimate, that source gets a terms check first.

**If no provider passes the terms check:** bring Eyal the choice between a paid plan that allows our use (approach 3), and prices as reported by web search for valuation and technicals only (approach 1, for prices alone), labeled as reported.

## Limits and costs

- **Daily brief:** once per calendar day, in a time zone set in the site config. **Each weekly brief:** once per 7 days. **Fresh full report:** once a month, counting as each weekly brief's use for that week.
- **No paying for the same content twice:** the earnings brief only rewrites after a new quarterly report. Until then it shows the latest one and says when the next report is due.
- Each piece logs its tokens, searches and cost in the database. The cost shows under the piece, which helps Eyal set the budget.
- **Estimated cost on Opus:** a daily brief about $0.60 to $1.00 with page reading; a weekly brief about $1 to $2 (to be measured). At full use, $50 to $90 a month. The Console's monthly limit is the hard stop; Eyal raises it as needed.
- Heavier pieces might pass Vercel's 300 seconds. Our code gathers and computes the data first, so the AI needs fewer searches. If a piece still runs too long, it moves to a background job on GitHub Actions.

## Quality control

Each kind of piece is checked before it goes on the site, and checked again by code every time it is written.

- **Every time, by our code:**
  - Every direct quote from an official document is found word for word in it.
  - Every figure that comes from the data tables matches them.
  - The required sections and the closing AI note are present.
  - No forbidden words or patterns appear: verdicts, "should buy", price targets, em dashes, and the avoid-list. A failed check shows a warning on the piece, and the result is logged.
- **Before a kind of piece goes live:**
  - It is written on at least two real cases (like the cost test).
  - Its figures and quotes are checked against the sources.
  - Eyal reads them and approves.
  - Weekly briefs open up only after this, as Eyal asked.
- **Afterwards:** what Eyal flags goes back into the shared instructions, and the checks above get rerun on the saved cases.

## Where it appears on the site

A new **Research** tab: the daily brief at the top, the eight weekly briefs below it, each with its date and its "write a new one" button (greyed out while its limit is in effect), and a link to the full report page. The look is decided with Eyal, in both themes, when the first piece is built.

## Order (Eyal's pick)

1. The shared instructions (5.3), tested on real examples.
2. The collector (5.4).
3. The first piece end to end, on the private site: the earnings brief.
4. The other SEC-only pieces: business and financials, industry, risks and catalysts. Then the daily brief.
5. In parallel from the start: the terms check for a market data provider and the US Treasury, then the data layer.
6. Then valuation and the DCF, technicals, ownership and analysts, and bull, bear and base.
7. The full report page, and the monthly refresh.
8. The security and error check (5.11).

The roadmap's Phase 5 sub-steps get rewritten to this order once the design is approved.

## Left to the builder

The exact wording of the instructions (tested), the table layouts, the provider (from the terms check, with Eyal approving its address for Claude's workspace), how each piece's page looks (checked with Eyal in both themes), and the per-piece tuning of effort and search caps.

## Calls made in this design (confirmed by Eyal, 2026-12-09)

- The daily digest folds into the daily brief; the old "research papers" fold into the weekly briefs.
- The DCF shows cases and a reverse DCF, without a single "fair value" or a probability-weighted blend.
- The first daily brief covers the last 7 days. "Once a day" means once per calendar day in a time zone you set; "once a week" means once per 7 days. The monthly full refresh counts as that week's use of each weekly brief.
- The earnings brief only rewrites after a new quarterly report.
- Each piece shows what it cost.
- Quality control as described above, before and after each piece goes live.
- A new Research tab holds everything.
- Heavy pieces move to GitHub Actions only if they don't fit in Vercel's 300 seconds.
- If no free provider passes the terms check, you choose between a paid plan and prices as reported.

## Who sees the site (answered by Eyal, 2026-12-09)

Only Eyal. Sometimes friends see it on his own laptop or PC. Nobody else gets access or a login, and nothing is sold or offered as a service. So the data provider's terms must allow personal use that others may sometimes see on the owner's screen. The terms check looks for wording on this in each provider's terms (for example "display to third parties" or "for your own use only") and flags any that rule it out.

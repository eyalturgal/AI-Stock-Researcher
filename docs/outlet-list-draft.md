# Outlet list for web search (draft for Eyal, 2026-12-09)

**What this is for.** The real AI cases showed that telling the AI to "prefer established outlets" barely changes what it cites: it uses whatever web search hands back, including sites that only repeat other outlets (Binance Square, BigGo Finance, TLDR Daily News). Claude's web search can be limited to a list of websites (`allowed_domains`). From 5.5 on, every AI piece would search only the sites below. The company's own documents and the SEC's are handed to the AI directly, so they do not depend on this list.

**How to edit it.** Strike a line to drop a site, or add one under the right heading. Each line covers the site and its subdomains (`nvidia.com` also covers `nvidianews.nvidia.com` and `blogs.nvidia.com`). Anthropic's documentation gives a limit of 64 sites; the API accepted 66 in our test, but we stay at or under 64.

**Tested 2026-12-09.** Every site below was accepted by Anthropic's API for this use (a test request on the smallest model, no search run, a fraction of a cent).

## The list (59 sites)

### Official (18)
The SEC, the tracked company and its seven peers, and the US government bodies that come up in its news. In the code, the company and peer websites will come from `src/config/stock.ts`, the only file allowed to name a company.

| Site | What it is |
|---|---|
| sec.gov | Filings |
| nvidia.com | The company: newsroom, investor site, blog |
| amd.com, intel.com, broadcom.com, marvell.com, tsmc.com, micron.com, asml.com | The seven peers |
| justice.gov | Justice Department (charges, export cases) |
| commerce.gov, bis.gov | Commerce Department and its export-control bureau |
| house.gov, senate.gov, congress.gov | Congress: hearings, committees, bills |
| federalreserve.gov, treasury.gov | Rates and the economy |
| ftc.gov | Competition cases |

### Financial news (8)
| Site | What it is |
|---|---|
| cnbc.com | Markets news, consensus figures (from LSEG or FactSet) |
| bloomberg.com | Markets and company news (often paywalled: search sees the summary) |
| finance.yahoo.com | Yahoo Finance's own reporting (it also republishes other sites) |
| foxbusiness.com | Markets news |
| morningstar.com | Research and market news |
| fortune.com | Business news |
| axios.com | Short news on business, tech and policy |
| theinformation.com | Tech industry reporting (paywalled) |

### General news (7)
| Site | What it is |
|---|---|
| washingtonpost.com | National news, policy |
| cnn.com, cbsnews.com, nbcnews.com, abcnews.com | US networks |
| npr.org | US public radio |
| time.com | News magazine |

### Asia and the supply chain (9)
| Site | What it is |
|---|---|
| nikkei.com | Japan and Asia business (Nikkei Asia) |
| scmp.com | Hong Kong, China |
| digitimes.com | Taiwan supply chain trade press |
| focustaiwan.tw, taipeitimes.com | Taiwan news |
| koreaherald.com, kedglobal.com | Korea (memory makers) |
| japantimes.co.jp | Japan |
| caixinglobal.com | China business |

### Tech and trade press (13)
| Site | What it is |
|---|---|
| techcrunch.com, venturebeat.com, siliconangle.com | Tech industry news |
| tomshardware.com | Chips and hardware |
| theregister.com | Enterprise tech news |
| semianalysis.com | Chip industry analysis (much is paywalled) |
| eetimes.com, semiengineering.com | Chip engineering trade press |
| servethehome.com, nextplatform.com, hpcwire.com | Servers, data centers, supercomputing |
| datacenterdynamics.com | Data center industry |
| technode.com | China tech |

### Research and data firms (4)
| Site | What it is |
|---|---|
| spglobal.com | S&P Global (market intelligence, ratings news) |
| factset.com | FactSet (earnings insight, consensus) |
| trendforce.com | Memory and chip market research |
| counterpointresearch.com | Chip and device market research |

## Your call (6)
These are accepted by the API, but they are opinion or aggregator sites. Each would add some coverage and some noise.

| Site | For | Against |
|---|---|---|
| investing.com | Fast market news | Much of it repeats other outlets |
| fool.com | Widely read analysis | Opinion pieces that promote stocks |
| seekingalpha.com | Many views, its own news desk | Most articles are by outside contributors |
| stockanalysis.com | Consensus figures, data | A data site, not a newsroom |
| gurufocus.com | Data, insider trades | Mostly automated articles |
| nasdaq.com | The exchange's own notices | Mostly republished articles from other sites |

## Not possible: these sites block Anthropic
The API refused these 20 sites for this use: they block Anthropic's web crawler. Web search cannot use them, with or without a list, which is why the sample pieces cited sites that repeat their stories.

Reuters, AP, the Wall Street Journal, the Financial Times, Barron's, MarketWatch, Investor's Business Daily, the New York Times, the Los Angeles Times, USA Today, the BBC, the Guardian, the Economist, the Atlantic, Business Insider, Politico, The Verge, Ars Technica, Wired, ZDNet.

## Left out on purpose
Sites the sample pieces cited that the list keeps out: Binance Square, BigGo Finance, Finexus, TLDR Daily News, ByteWire, Archyde, Blofin, AI Stock Wire, Trending Topics, investingLive, i10x, shattered.io, casrai.org, Techi, Diplomacy and Law, ChipDispatch, and MarketScreener (it reprints company releases, which the AI should take from the company itself).

## Trade-offs
- **A list can miss a real story** that only a small outlet carries. The AI cannot search outside the list at all.
- **Paywalled sites** (Bloomberg, The Information, SemiAnalysis) show search only a summary, so claims from them rest on that summary.
- **To check the effect,** one daily brief is rerun with the list once it is built (about $0.70), and its sources compared with the sample runs.

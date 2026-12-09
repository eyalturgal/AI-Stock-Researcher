// The kinds of AI-written piece, and what each one must contain.
//
// Only the daily brief and the earnings brief exist so far. The other weekly
// briefs in the design (docs/superpowers/specs/2026-12-09-ai-research-design.md)
// are added in their own stages.
//
// This file is imported by tests that run in plain Node, so it must not import
// "server-only", and it uses no enums (Node runs TypeScript by deleting the
// types, and an enum is not just a type).

export type PieceKind = "daily" | "earnings";

export type PieceSpec = {
  kind: PieceKind;
  title: string;
  // The "## " headings the piece must have, in this order.
  headings: readonly string[];
  // The shorter set of headings for a quiet day (daily brief only).
  quietHeadings?: readonly string[];
  // Lines that must appear, given by how they start.
  requiredLines?: readonly string[];
  usesWebSearch: boolean;
  maxTokens: number;
  // The piece's own part of the instructions, added to the shared part.
  instructions: string;
};

const daily: PieceSpec = {
  kind: "daily",
  title: "Daily brief",
  headings: [
    "What's new",
    "What it means for the business",
    "How each side reads it",
    "Numbers in context",
    "Where sources disagree",
    "What is still unknown",
    "What to watch next",
    "Sources",
  ],
  quietHeadings: ["What's new", "What to watch next", "Sources"],
  requiredLines: ["Tone of the news:", "What matters most:"],
  usesWebSearch: true,
  maxTokens: 32000,
  instructions: [
    "This is the daily brief: the overall summary of everything new about the company, with depth.",
    "",
    "What it covers:",
    "- Everything new since the last brief, which is given to you when there is one. When there is none, cover the window you are given; with no window either, cover the last 7 days.",
    "- Do not repeat what the last brief already said. When a story continues from it, give only what is new, and say in one line that the background is in the last brief.",
    "- Order the material by how official it is: the company's own filings and announcements first, then the industry (its peers, suppliers and customers), then media coverage.",
    "- Search the web for coverage of the company in the period, including stories the documents you are given do not mention.",
    "",
    "Sections, in order:",
    "- The title line, then \"What matters most:\" with one line on the most important development, then \"Tone of the news:\" with one of the tones listed below.",
    "- What's new: each development, with its trust label and source link.",
    "- What it means for the business: the effect on sales, margins and risks, as far as the sources support it.",
    "- How each side reads it: how optimists and skeptics read the news, each reading attributed to a named source. Set out both sides; argue for neither.",
    "- Numbers in context: the figures that moved, against the last quarter and the same quarter a year ago.",
    "- Where sources disagree: name the sources and what each says.",
    "- What is still unknown: the open questions the sources leave.",
    "- Timeline: only when a story has run over several days. Leave this heading out otherwise. When you use it, put it between What is still unknown and What to watch next.",
    "- What to watch next: upcoming dates and deadlines, each with its source.",
    "- Sources.",
    "",
    "A quiet day: when little happened, use the tone Quiet and write the short version, with only these sections: What's new (what little happened), What to watch next, and Sources.",
    "",
    "Length: about 800 to 1,200 words on a normal day, and up to 1,500 when a lot happened, not counting the Sources list. The quiet version stays under 300 words. When something has to go, cut media coverage and opinion before official news, and keep every claim's source link.",
  ].join("\n"),
};

const earnings: PieceSpec = {
  kind: "earnings",
  title: "Earnings",
  headings: [
    "Key findings",
    "Results",
    "By business",
    "The company's outlook",
    "What management said",
    "What stood out",
    "Data gaps",
    "Sources",
  ],
  // Web search is only for the analysts' consensus, as reported.
  usesWebSearch: true,
  maxTokens: 32000,
  instructions: [
    "This is the earnings brief: the company's results for the quarter in the documents you are given. Write about that quarter only. If web search turns up a later quarter's results, leave them out.",
    "",
    "How to write it:",
    "- Use the figures and comparison periods the company's documents use (the same quarter a year ago, the last quarter, the year to date). Copy each figure as the documents give it.",
    "- Analysts' consensus (what analysts expected before the results) appears only as reported, credited to the outlet or data firm that published it, and labeled Reported. Use web search for it. If you cannot find it, say so under Data gaps.",
    "- Compare the company's outlook with its results, and say where the documents do not give a figure.",
    "",
    "Sections, in order:",
    "- The title line.",
    "- Key findings: the three to five things that matter most, each in one or two lines.",
    "- Results: revenue, margins, profit and cash flow, against the comparison periods.",
    "- By business: each segment or market the company reports.",
    "- The company's outlook: its guidance for the next period, as stated, and against the results just reported.",
    "- What management said: short quotes from the documents, credited and linked.",
    "- What stood out: what changed from earlier quarters, and what was unusual. If you compare with the consensus, credit it.",
    "- Data gaps: what the documents and searches did not answer.",
    "- Sources.",
  ].join("\n"),
};

export const PIECES: Record<PieceKind, PieceSpec> = { daily, earnings };

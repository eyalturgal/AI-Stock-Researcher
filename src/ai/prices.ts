// What an AI request costs, from the usage numbers the API reports.
//
// Moved here from the 5.1 cost test (scripts/ai-cost-test.mjs), which now
// imports it, so the cost test and the site price pieces the same way. The
// Console's cost page has the amount actually billed.
//
// This file is imported by tests that run in plain Node, so it must not import
// "server-only". The SDK import is for its types only.

import type Anthropic from "@anthropic-ai/sdk";

export type Usage = Anthropic.Beta.BetaUsage;

// Dollars per million tokens.
type Rates = { input: number; cacheWrite: number; cacheRead: number; output: number };

// From Anthropic's pricing page
// (https://platform.claude.com/docs/en/about-claude/pricing, read 2026-11-21,
// checked unchanged 2026-12-05). Haiku 5.5 has a second, higher price list
// for prompts over 100,000 tokens.
export const PRICES: Record<string, Rates & { over100k?: Rates }> = {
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

// $10 per 1,000 web searches, the same on every model.
export const SEARCH_PRICE = 0.01;

export function sumUsage(calls: readonly Usage[]) {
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
export function priceOf(model: string, calls: readonly Usage[]): { cost: number; costIfLower: number } {
  const base = PRICES[model];
  if (!base) throw new Error(`No price list for the model ${model}. Add it to PRICES in src/ai/prices.ts.`);
  let cost = 0;
  let costIfLower = 0;
  for (const usage of calls) {
    const one = sumUsage([usage]);
    const prompt = one.input + one.cacheWrite + one.cacheRead;
    const rates = base.over100k && prompt > 100_000 ? base.over100k : base;
    const at = (r: Rates) =>
      (one.input * r.input + one.cacheWrite * r.cacheWrite + one.cacheRead * r.cacheRead + one.output * r.output) / 1e6;
    cost += at(rates) + one.searches * SEARCH_PRICE;
    costIfLower += at(base) + one.searches * SEARCH_PRICE;
  }
  return { cost, costIfLower };
}

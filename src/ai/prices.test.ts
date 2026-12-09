// Tests for the cost math. Run with `npm test`.
//
// The expected costs were worked out by hand from Anthropic's price list
// (dollars per million tokens), as in the 5.1 cost test:
//   Sonnet 5.5: 15,000 x $2 + 2,500 x $10 = $0.03 + $0.025 = $0.055
//   Opus 5.5:   15,000 x $4 + 2,500 x $20 = $0.06 + $0.05  = $0.11
//   Haiku 5.5, two requests, each with one search ($0.01):
//     9,000 x $0.10 + 300 x $0.50 + $0.01                  = $0.01105
//     over 100,000 tokens, so the higher list:
//     120,000 x $0.50 + 2,500 x $2.50 + $0.01              = $0.07625
//     total $0.0873; at the lower list the second request is
//     120,000 x $0.10 + 2,500 x $0.50 + $0.01 = $0.02325, total $0.0343

import { test } from "node:test";
import assert from "node:assert/strict";
import { priceOf } from "./prices.ts";
import type { Usage } from "./prices.ts";

// A usage report with every field the API sends, as the API sends it.
function usage(input: number, output: number, searches = 0): Usage {
  return {
    cache_creation: null,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    fallback_credit: null,
    inference_geo: null,
    input_tokens: input,
    iterations: null,
    output_tokens: output,
    output_tokens_details: { thinking_tokens: 0 },
    server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 },
    service_tier: "standard",
    speed: null,
  } as Usage;
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

test("prices match the hand-checked cases from the cost test", () => {
  assert.equal(round4(priceOf("claude-sonnet-5-5", [usage(15_000, 2_500)]).cost), 0.055);
  assert.equal(round4(priceOf("claude-opus-5-5", [usage(15_000, 2_500)]).cost), 0.11);

  const haiku = priceOf("claude-haiku-5-5", [usage(9_000, 300, 1), usage(120_000, 2_500, 1)]);
  assert.equal(round4(haiku.cost), 0.0873);
  assert.equal(round4(haiku.costIfLower), 0.0343);
});

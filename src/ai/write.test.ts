// Tests for the writer. Run with `npm test`.
//
// The writer talks to Claude through a client it is given. Here it is given a
// stand-in ("stub") that records each request and answers with messages
// scripted in the shape the API really sends, so no request leaves this
// computer and nothing is spent. Errors are made with the SDK's own error
// class, the way the real client raises them.

import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { writePiece } from "./write.ts";
import type { ClaudeClient, WriteInput } from "./write.ts";
import type { SourceText } from "./checks.ts";
import type { Usage } from "./prices.ts";

type Message = Anthropic.Beta.BetaMessage;
type Block = Anthropic.Beta.BetaContentBlock;
// The request as the stub saw it. Only the fields the tests read are named.
type Seen = {
  model: string;
  max_tokens: number;
  thinking: { type: string };
  output_config: { effort: string };
  betas: string[];
  fallbacks: unknown;
  system: string;
  messages: { role: string; content: unknown }[];
  tools?: { type: string; name: string; max_uses?: number; max_content_tokens?: number; allowed_callers?: string[] }[];
};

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

const text = (t: string) => ({ type: "text", text: t, citations: null }) as Block;
const search = (id: string, results: number) =>
  [
    { type: "server_tool_use", id, name: "web_search", input: { query: "the company news" } },
    {
      type: "web_search_tool_result",
      tool_use_id: id,
      content: Array.from({ length: results }, (_, i) => ({
        type: "web_search_result",
        url: `https://news.example.com/${i}`,
        title: `Story ${i}`,
        encrypted_content: "opaque",
        page_age: null,
      })),
    },
  ] as Block[];

function answer(stop: Message["stop_reason"], content: Block[], used = usage(1_000, 500), model = "claude-opus-5-5"): Message {
  return {
    id: "msg_test",
    container: null,
    content,
    context_management: null,
    diagnostics: null,
    model,
    role: "assistant",
    stop_details: null,
    stop_reason: stop,
    stop_sequence: null,
    type: "message",
    usage: used,
  } as Message;
}

// A client that answers with the scripted messages in turn, or fails with a
// scripted error, and records every request it is sent.
function stub(script: (Message | Error)[]) {
  const seen: Seen[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: unknown) {
          seen.push(structuredClone(params) as Seen);
          const next = script.shift();
          return {
            finalMessage: async () => {
              if (!next) throw new Error("the stub ran out of answers");
              if (next instanceof Error) throw next;
              return next;
            },
          };
        },
      },
    },
  };
  return { client: client as unknown as ClaudeClient, seen };
}

const apiError = (status: number, error: object) =>
  Anthropic.APIError.generate(status, { type: "error", error }, undefined, new Headers());

const SOURCES: SourceText[] = [
  { title: "Quarterly results release", url: "https://www.sec.gov/Archives/r.htm", text: "Revenue $ 1,000", official: true },
  { title: "A news story", url: "https://news.example.com/s", text: "Shares rose.", official: false },
];

const input = (over: Partial<WriteInput> = {}): WriteInput => ({
  kind: "daily",
  today: "2026-12-09",
  sources: SOURCES,
  pageReading: false,
  ...over,
});

test("the request carries the model, settings, fallback and direct search", async () => {
  const { client, seen } = stub([answer("end_turn", [...search("s1", 2), text("The brief.")])]);
  await writePiece(client, input());
  const params = seen[0];
  assert.equal(params.model, "claude-opus-5-5");
  assert.equal(params.max_tokens, 32000);
  assert.deepEqual(params.thinking, { type: "adaptive" });
  assert.equal(params.output_config.effort, "medium");
  assert.equal(params.fallbacks, "default");
  assert.ok(params.betas.includes("server-side-fallback-2026-07-01"));
  assert.ok(params.system.includes("## What's new"), "the daily brief's prompt was not used");
  const webSearch = params.tools?.find((t) => t.name === "web_search");
  assert.ok(webSearch, "no web search tool");
  assert.equal(webSearch.type, "web_search_20260209");
  assert.deepEqual(webSearch.allowed_callers, ["direct"]);
  assert.equal(webSearch.max_uses, 5);
  assert.equal(params.tools?.find((t) => t.name === "web_fetch"), undefined);
});

test("page reading adds the fetch tool, called directly", async () => {
  const { client, seen } = stub([answer("end_turn", [...search("s1", 2), text("The brief.")])]);
  await writePiece(client, input({ pageReading: true }));
  const webFetch = seen[0].tools?.find((t) => t.name === "web_fetch");
  assert.ok(webFetch, "no web fetch tool");
  assert.equal(webFetch.type, "web_fetch_20260209");
  assert.deepEqual(webFetch.allowed_callers, ["direct"]);
  assert.equal(webFetch.max_uses, 3);
  assert.equal(webFetch.max_content_tokens, 8000);
});

test("sources, the last brief and the window go into the user message", async () => {
  const { client, seen } = stub([answer("end_turn", [...search("s1", 2), text("The brief.")])]);
  await writePiece(client, input({ previous: "Yesterday's brief.", window: { from: "2026-12-02", to: "2026-12-09" } }));
  const message = seen[0].messages[0];
  assert.equal(message.role, "user");
  const content = String(message.content);
  assert.ok(
    content.includes(
      '<document title="Quarterly results release" source="https://www.sec.gov/Archives/r.htm" official="yes">Revenue $ 1,000</document>',
    ),
  );
  assert.ok(content.includes('<document title="A news story" source="https://news.example.com/s" official="no">Shares rose.</document>'));
  assert.ok(content.includes("Yesterday's brief."));
  assert.ok(content.includes("2026-12-02") && content.includes("2026-12-09"));
});

test("a paused turn is continued", async () => {
  const first = answer("pause_turn", [...search("s1", 2), text("Part one.")]);
  const { client, seen } = stub([first, answer("end_turn", [text("Part two.")])]);
  const piece = await writePiece(client, input());
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[1].messages.at(-1), { role: "assistant", content: first.content });
  assert.ok(piece.markdown.includes("Part one.") && piece.markdown.includes("Part two."));
});

test("no search results twice gives searchFailed", async () => {
  const { client, seen } = stub([
    answer("end_turn", [...search("s1", 0), text("First try.")]),
    answer("end_turn", [...search("s2", 0), text("Second try.")]),
  ]);
  const piece = await writePiece(client, input());
  assert.equal(seen.length, 2);
  assert.equal(piece.searchFailed, true);
  assert.equal(piece.ok, true);
  assert.equal(piece.usage.length, 2);
});

test("a retry that finds results replaces the first try", async () => {
  const { client, seen } = stub([
    answer("end_turn", [...search("s1", 0), text("First try.")]),
    answer("end_turn", [...search("s2", 3), text("Second try.")]),
  ]);
  const piece = await writePiece(client, input());
  assert.equal(seen.length, 2);
  assert.equal(piece.searchFailed, false);
  assert.equal(piece.markdown, "Second try.");
  assert.equal(piece.usage.length, 2);
});

test("a refusal comes back not ok, with the reason, and is not retried", async () => {
  const refused = answer("refusal", []);
  refused.stop_details = { type: "refusal", category: null, explanation: "Declined." } as Message["stop_details"];
  const { client, seen } = stub([refused]);
  const piece = await writePiece(client, input());
  assert.equal(piece.ok, false);
  assert.match(piece.error ?? "", /refusal/);
  assert.equal(seen.length, 1);
});

test("an answer with only tool calls comes back not ok", async () => {
  const { client } = stub([answer("end_turn", search("s1", 2))]);
  const piece = await writePiece(client, input());
  assert.equal(piece.ok, false);
  assert.equal(piece.markdown, "");
  assert.match(piece.error ?? "", /end_turn/);
});

test("a piece cut off at the token limit comes back not ok", async () => {
  const { client } = stub([answer("max_tokens", [...search("s1", 2), text("The brief, cut")])]);
  const piece = await writePiece(client, input());
  assert.equal(piece.ok, false);
  assert.match(piece.error ?? "", /max_tokens/);
});

test("a turn still paused after 5 requests comes back not ok", async () => {
  const paused = () => answer("pause_turn", [...search("s", 2), text("Searching some more.")]);
  const { client, seen } = stub([paused(), paused(), paused(), paused(), paused()]);
  const piece = await writePiece(client, input());
  assert.equal(seen.length, 5);
  assert.equal(piece.ok, false);
  assert.match(piece.error ?? "", /pause_turn/);
});

test("a reached spend limit stops with a plain message", async () => {
  const { client, seen } = stub([
    apiError(400, {
      type: "invalid_request_error",
      message: "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.",
    }),
  ]);
  await assert.rejects(writePiece(client, input()), /spend limit/);
  assert.equal(seen.length, 1);
});

test("a spend limit reached in the middle of a run sends nothing more", async () => {
  const { client, seen } = stub([
    answer("pause_turn", [...search("s1", 2), text("Part one.")]),
    apiError(429, {
      type: "rate_limit_error",
      message: "Spend limit reached.",
      details: { error_code: "enforced_spend_limit_reached" },
    }),
    answer("end_turn", [text("Never sent.")]),
  ]);
  await assert.rejects(writePiece(client, input()), /spend limit/);
  assert.equal(seen.length, 2);
});

test("other errors pass through unchanged", async () => {
  const overloaded = apiError(529, { type: "overloaded_error", message: "Overloaded" });
  const { client } = stub([overloaded]);
  await assert.rejects(writePiece(client, input()), (error) => error === overloaded);
});

test("cost and checks are attached", async () => {
  // Opus 5.5: 15,000 x $4 + 2,500 x $20 per million tokens, plus one search at
  // $0.01: $0.06 + $0.05 + $0.01 = $0.12.
  const { client } = stub([
    answer("end_turn", [...search("s1", 2), text("The brief.")], usage(15_000, 2_500, 1), "claude-opus-4-8"),
  ]);
  const piece = await writePiece(client, input());
  assert.equal(Math.round(piece.cost * 10_000) / 10_000, 0.12);
  assert.deepEqual(
    piece.checks.map((c) => c.name),
    ["headings", "ai-note", "avoid", "quotes", "figures"],
  );
  assert.equal(piece.servedBy, "claude-opus-4-8");
  assert.equal(piece.kind, "daily");
});

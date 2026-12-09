// The writer: asks Claude for one piece, then prices it and runs the checks.
//
// It gets the Claude client as an input instead of making its own, so tests
// can hand it a stand-in and nothing is spent (src/ai/write.test.ts). The real
// client comes from src/ai/client.ts, on the server only.
//
// How a piece is written (design: docs/superpowers/specs/2026-12-09-ai-research-design.md,
// and the 5.1 cost test's lessons in ROADMAP.md):
// - Opus 5.5 at "medium" effort, streamed. If Opus declines the request,
//   Anthropic's server-side fallback runs it on another model in the same call.
// - Web search runs as direct calls, at most 5. When a search turn pauses,
//   the answer is sent back so the server can carry on.
// - If no search brought back results, the whole request is tried once more.
//
// This file is imported by tests that run in plain Node, so it must not import
// "server-only", and its imports end in ".ts". The SDK import is for types.

import type Anthropic from "@anthropic-ai/sdk";
import { checkPiece } from "./checks.ts";
import type { Check, SourceText } from "./checks.ts";
import { buildSystemPrompt } from "./instructions.ts";
import { PIECES } from "./pieces.ts";
import type { PieceKind } from "./pieces.ts";
import { priceOf } from "./prices.ts";
import type { Usage } from "./prices.ts";

// The model and effort for every piece. One setting, so everything works the
// same with another model (it also needs a row in PRICES, src/ai/prices.ts).
export const MODEL = "claude-opus-5-5";
export const EFFORT = "medium";

const MAX_SEARCHES = 5;
const MAX_PAGES = 3;
// How many requests one try may take when search turns pause.
const MAX_REQUESTS_PER_TRY = 5;

export type ClaudeClient = Pick<Anthropic, "beta">;

export type WriteInput = {
  kind: PieceKind;
  today: string; // "2026-12-09"
  sources: readonly SourceText[];
  previous?: string; // the last daily brief, so nothing repeats
  window?: { from: string; to: string };
  pageReading: boolean; // false in Claude's workspace, where Anthropic refuses it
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

type Block = Anthropic.Beta.BetaContentBlock;
// The request, typed as the SDK's own stream() takes it.
type Params = Parameters<ClaudeClient["beta"]["messages"]["stream"]>[0];

// Outside text goes into an attribute, so a double quote in it is swapped
// for a single one.
const attribute = (value: string) => value.replace(/"/g, "'");

function userMessage(input: WriteInput): string {
  const parts = input.sources.map(
    (s) =>
      `<document title="${attribute(s.title)}" source="${attribute(s.url)}" official="${s.official ? "yes" : "no"}">${s.text}</document>`,
  );
  if (input.previous) parts.push(`The last brief, so nothing repeats:\n<last_brief>\n${input.previous}\n</last_brief>`);
  if (input.window) parts.push(`Cover the window from ${input.window.from} to ${input.window.to}.`);
  parts.push(`Write the ${PIECES[input.kind].title.toLowerCase()} now, following your instructions.`);
  return parts.join("\n\n");
}

function tools(input: WriteInput): NonNullable<Params["tools"]> {
  const list: NonNullable<Params["tools"]> = [
    { type: "web_search_20260209", name: "web_search", max_uses: MAX_SEARCHES, allowed_callers: ["direct"] },
  ];
  if (input.pageReading) {
    list.push({
      type: "web_fetch_20260209",
      name: "web_fetch",
      max_uses: MAX_PAGES,
      max_content_tokens: 8000,
      allowed_callers: ["direct"],
    });
  }
  return list;
}

// Did any search bring back results? A failed search comes back as an error
// object in place of the list of results.
function gotSearchResults(content: readonly Block[]): boolean {
  return content.some((b) => b.type === "web_search_tool_result" && Array.isArray(b.content) && b.content.length > 0);
}

// The text blocks, with a paragraph break wherever a tool call came between two.
function textOf(content: readonly Block[]): string {
  let text = "";
  let previous: string | null = null;
  for (const block of content) {
    if (block.type === "text") text += (previous && previous !== "text" ? "\n\n" : "") + block.text;
    previous = block.type;
  }
  return text.trim();
}

type Try = { message: Anthropic.Beta.BetaMessage; content: Block[]; usage: Usage[] };

// One try: the request, plus the continuations of any paused turn.
async function oneTry(client: ClaudeClient, params: Params): Promise<Try> {
  const content: Block[] = [];
  const usage: Usage[] = [];
  let messages = params.messages;
  let message: Anthropic.Beta.BetaMessage | undefined;
  for (let request = 0; request < MAX_REQUESTS_PER_TRY; request++) {
    message = await client.beta.messages.stream({ ...params, messages }).finalMessage();
    usage.push(message.usage);
    content.push(...message.content);
    if (message.stop_reason !== "pause_turn") break;
    messages = [...messages, { role: "assistant", content: message.content }];
  }
  return { message: message!, content, usage };
}

// The two ways the Console's monthly spend limit shows up: a 400 whose message
// mentions usage limits, or a 429 whose code says the limit was enforced.
function isSpendLimit(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: number; message?: string; errorCode?: string | null; details?: { error_code?: string } | null };
  if (e.status === 400 && String(e.message ?? "").includes("usage limits")) return true;
  const code = e.errorCode ?? e.details?.error_code;
  return e.status === 429 && code === "enforced_spend_limit_reached";
}

export async function writePiece(client: ClaudeClient, input: WriteInput): Promise<WrittenPiece> {
  const spec = PIECES[input.kind];
  const started = Date.now();
  const params: Params = {
    model: MODEL,
    max_tokens: spec.maxTokens,
    thinking: { type: "adaptive" },
    output_config: { effort: EFFORT },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: buildSystemPrompt(input.kind, input.today),
    messages: [{ role: "user", content: userMessage(input) }],
    ...(spec.usesWebSearch ? { tools: tools(input) } : {}),
  };

  const usage: Usage[] = [];
  let attempt: Try;
  let searchFailed = false;
  try {
    attempt = await oneTry(client, params);
    usage.push(...attempt.usage);
    if (spec.usesWebSearch && attempt.message.stop_reason !== "refusal" && !gotSearchResults(attempt.content)) {
      attempt = await oneTry(client, params);
      usage.push(...attempt.usage);
      searchFailed = !gotSearchResults(attempt.content);
    }
  } catch (error) {
    if (isSpendLimit(error)) {
      throw new Error(
        `The monthly spend limit set in the Claude Console was reached: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    throw error;
  }

  const { message, content } = attempt;
  const markdown = textOf(content);
  const stopReason = message.stop_reason;
  let error: string | undefined;
  if (stopReason === "refusal") {
    const category = message.stop_details?.category;
    error = `The request was declined (stop reason: refusal${category ? `, ${category}` : ""}).`;
  } else if (!markdown) {
    error = `The answer had no text (stop reason: ${stopReason}).`;
  } else if (stopReason === "max_tokens") {
    error = "The piece was cut off at its length limit (stop reason: max_tokens).";
  } else if (stopReason !== "end_turn") {
    // Still paused after the last continuation, or any other unfinished stop.
    error = `The piece was not finished (stop reason: ${stopReason}).`;
  }

  return {
    kind: input.kind,
    markdown,
    ok: error === undefined,
    stopReason,
    searchFailed,
    servedBy: message.model,
    seconds: (Date.now() - started) / 1000,
    usage,
    // Priced at the requested model's rates. If the fallback served the piece,
    // the Console's cost page has the exact amount.
    cost: priceOf(MODEL, usage).cost,
    checks: checkPiece(markdown, spec, input.sources),
    ...(error ? { error } : {}),
  };
}

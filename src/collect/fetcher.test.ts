// Tests for the collector's fetcher. Run with `npm test`.
//
// The internet is played by a stand-in that records every request and
// answers as each test says. Pauses are recorded instead of waited for.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createFetcher } from "./fetcher.ts";

const USER_AGENT = "Test Site test@example.com";
const NEWSROOM_AGENT = "AI Stock Researcher (non-commercial research site)";

function stand_in(answers: (() => Response)[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const waits: number[] = [];
  let next = 0;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    const answer = answers[Math.min(next++, answers.length - 1)];
    return answer();
  }) as typeof fetch;
  const wait = async (ms: number) => {
    waits.push(ms);
  };
  return { calls, waits, fetcher: createFetcher({ userAgent: USER_AGENT, fetchImpl, wait }) };
}

const json = (value: unknown) => () => new Response(JSON.stringify(value), { status: 200 });

test("SEC requests carry the User-Agent and wait their turn", async () => {
  const { calls, waits, fetcher } = stand_in([json({ a: 1 }), json({ b: 2 })]);
  assert.deepEqual(await fetcher.json("https://data.sec.gov/one.json"), { a: 1 });
  assert.deepEqual(await fetcher.json("https://data.sec.gov/two.json"), { b: 2 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers["User-Agent"], USER_AGENT);
  assert.equal(calls[1].headers["User-Agent"], USER_AGENT);
  assert.deepEqual(waits, [250]);
});

test("a busy answer is tried once more, then fails with a plain message", async () => {
  const { calls, waits, fetcher } = stand_in([() => new Response("busy", { status: 503 })]);
  await assert.rejects(fetcher.json("https://data.sec.gov/busy.json"), (error: Error) => {
    assert.match(error.message, /status 503/);
    assert.ok(!error.message.includes(USER_AGENT));
    return true;
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [5000]);
});

test("a document is cut at maxBytes", async () => {
  const { calls, fetcher } = stand_in([() => new Response("x".repeat(10_000), { status: 200 })]);
  const text = await fetcher.text("https://www.sec.gov/Archives/doc.htm", 4_000);
  assert.equal(text.length, 4_000);
  assert.equal(calls[0].headers.Range, "bytes=0-3999");
});

test("the feed is read with the newsroom's User-Agent", async () => {
  const { calls, waits, fetcher } = stand_in([() => new Response("<rss></rss>", { status: 200 })]);
  assert.equal(await fetcher.feed("https://news.example.com/feed.xml"), "<rss></rss>");
  assert.equal(calls[0].headers["User-Agent"], NEWSROOM_AGENT);
  assert.deepEqual(waits, []);
});

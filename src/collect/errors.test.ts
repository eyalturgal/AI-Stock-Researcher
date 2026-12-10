// Tests for the collector's error messages. Run with `npm test`.
//
// The collector's logs and issues are public, so a message must never carry
// the data it was saving or any part of the database address.

import { test } from "node:test";
import assert from "node:assert/strict";
import { plainError } from "./errors.ts";

const DOCUMENT = "Revenue was $115.8 billion. ".repeat(10_000);

// What drizzle throws when a query fails: the SQL and every value it sent.
function failedQuery(code: string) {
  const cause = Object.assign(new Error("could not extend file: No space left on device"), { code });
  return Object.assign(new Error(`Failed query: insert into "document_texts" values ($1)\nparams: ${DOCUMENT}`), {
    cause,
  });
}

test("a failed database query becomes a short message without the data", () => {
  const message = plainError(failedQuery("53100"));
  assert.equal(message, "The database refused a change (53100)");
});

test("a connection problem shows its code, not the database address", () => {
  const error = Object.assign(new Error("getaddrinfo ENOTFOUND ep-secret-host-123.neon.tech"), { code: "ENOTFOUND" });
  assert.equal(plainError(error), "A database or network problem (ENOTFOUND)");
  const login = Object.assign(new Error('password authentication failed for user "owner"'), { code: "28P01" });
  assert.equal(plainError(login), "A database or network problem (28P01)");
});

test("our own messages pass through, cut to a readable length", () => {
  assert.equal(plainError(new Error("The SEC answered with status 503 for https://x")), "The SEC answered with status 503 for https://x");
  assert.ok(plainError(new Error("x".repeat(5_000))).length <= 300);
  assert.equal(plainError("plain text"), "plain text");
});

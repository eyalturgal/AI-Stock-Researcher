// Tests for "how long ago" wording. Run with `npm test`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { timeAgo } from "./time-ago.ts";

const NOW = new Date("2026-12-10T12:00:00Z");
const before = (ms: number) => new Date(NOW.getTime() - ms);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

test("how long ago, in words", () => {
  assert.equal(timeAgo(before(0), NOW), "less than a minute ago");
  assert.equal(timeAgo(before(61 * SECOND), NOW), "1 minute ago");
  assert.equal(timeAgo(before(59 * MINUTE), NOW), "59 minutes ago");
  assert.equal(timeAgo(before(60 * MINUTE), NOW), "1 hour ago");
  assert.equal(timeAgo(before(36 * HOUR), NOW), "36 hours ago");
  assert.equal(timeAgo(before(49 * HOUR), NOW), "2 days ago");
});

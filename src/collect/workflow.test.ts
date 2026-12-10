// Tests for the collector's GitHub workflow and script settings. Run with
// `npm test`. These read the two files' text, since GitHub runs the one and
// the other only runs against a real database.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("../../.github/workflows/collector.yml", import.meta.url), "utf8");
const script = readFileSync(new URL("../../scripts/collect.mjs", import.meta.url), "utf8");

test("a run stopped by the time limit or cancelled also opens the issue", () => {
  assert.match(workflow, /if: failure\(\) \|\| cancelled\(\)/);
});

test("the issue text is cut to fit GitHub's limit", () => {
  assert.match(workflow, /head -c 60000 collect-result\.txt/);
});

test("the database connection gives up instead of hanging until the time limit", () => {
  assert.match(script, /connectionTimeoutMillis: 10_000/);
  assert.match(script, /query_timeout: 60_000/);
});

test("the script's own error message goes through plainError", () => {
  assert.match(script, /import \{ plainError \} from "\.\.\/src\/collect\/errors\.ts";/);
  assert.match(script, /The collector stopped: \$\{plainError\(error\)\}/);
});

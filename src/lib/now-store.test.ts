// Tests for the browser clock behind "how long ago" lines. Run with `npm test`.
// Time and the minute timer are played by stand-ins.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createNowStore } from "./now-store.ts";

function fakeClock(start: number) {
  const clock = {
    time: start,
    tick: null as (() => void) | null,
    stopped: 0,
    now: () => clock.time,
    every: (fn: () => void, ms: number) => {
      assert.equal(ms, 60_000);
      clock.tick = fn;
      return 1;
    },
    stop: () => {
      clock.stopped++;
    },
  };
  return clock;
}

test("the clock reads the time when the line appears, then every minute", () => {
  const clock = fakeClock(1_000);
  const store = createNowStore(clock);
  assert.equal(store.getSnapshot(), null);
  assert.equal(store.getServerSnapshot(), null);
  let changes = 0;
  const unsubscribe = store.subscribe(() => changes++);
  assert.equal(store.getSnapshot(), 1_000);
  assert.equal(changes, 1);
  clock.time = 61_000;
  clock.tick!();
  assert.equal(store.getSnapshot(), 61_000);
  assert.equal(changes, 2);
  unsubscribe();
  assert.equal(clock.stopped, 1);
});

test("a line that appears again later reads the time afresh", () => {
  const clock = fakeClock(1_000);
  const store = createNowStore(clock);
  store.subscribe(() => {})();
  clock.time = 8 * 60 * 60 * 1_000;
  store.subscribe(() => {});
  assert.equal(store.getSnapshot(), 8 * 60 * 60 * 1_000);
});

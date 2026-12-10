// A clock for "how long ago" lines in the browser, read through React's
// useSyncExternalStore.
//
// It reads the time each time a line appears, and again every minute while
// it is shown. The site moves between tabs without reloading the page, so
// reading the time once, when the page first loaded, would make a line seen
// hours later understate the age. On the server there is no clock
// (getServerSnapshot is null), so the line shows a date there instead.

type Clock = {
  now: () => number;
  every: (fn: () => void, ms: number) => unknown;
  stop: (timer: unknown) => void;
};

export type NowStore = {
  subscribe(onChange: () => void): () => void;
  getSnapshot(): number | null;
  getServerSnapshot(): null;
};

const MINUTE = 60_000;

const browserClock: Clock = {
  now: () => Date.now(),
  every: (fn, ms) => setInterval(fn, ms),
  stop: (timer) => clearInterval(timer as ReturnType<typeof setInterval>),
};

export function createNowStore(clock: Clock = browserClock): NowStore {
  let current: number | null = null;
  return {
    subscribe(onChange) {
      current = clock.now();
      onChange();
      const timer = clock.every(() => {
        current = clock.now();
        onChange();
      }, MINUTE);
      return () => clock.stop(timer);
    },
    getSnapshot: () => current,
    getServerSnapshot: () => null,
  };
}

// How the collector reads from the SEC and from the newsroom feed.
//
// The SEC allows 10 requests a second and asks every program to say who it
// is (the User-Agent, from the SEC_USER_AGENT setting). The collector asks
// one thing at a time, a quarter of a second apart, which stays well under.
// A busy answer (429, or a 5xx server error) or a dropped connection is tried
// once more after a pause, then the request fails with a plain message.
// Messages never include the User-Agent, which holds a contact email: the
// collector's logs on GitHub are public.

export type Fetcher = {
  // An SEC address that answers with JSON (the list of a company's filings).
  json<T>(url: string): Promise<T>;
  // The start of an SEC page or document, up to maxBytes.
  text(url: string, maxBytes: number): Promise<string>;
  // The company's newsroom feed.
  feed(url: string): Promise<string>;
};

// The newsroom gets the same introduction the website uses (src/lib/newsroom.ts).
const NEWSROOM_USER_AGENT = "AI Stock Researcher (non-commercial research site)";

// Give up on any one request after 15 seconds.
const TIMEOUT_MS = 15_000;

export function createFetcher(options: {
  userAgent: string;
  gapMs?: number;
  retryWaitMs?: number;
  fetchImpl?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
}): Fetcher {
  const {
    userAgent,
    gapMs = 250,
    retryWaitMs = 5_000,
    fetchImpl = fetch,
    wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = options;

  // SEC requests wait in a line: each starts after the one before it ends,
  // and after a pause of gapMs.
  let line: Promise<unknown> = Promise.resolve();
  let first = true;
  function inTurn<T>(job: () => Promise<T>): Promise<T> {
    const turn = line.then(async () => {
      if (!first) await wait(gapMs);
      first = false;
      return job();
    });
    line = turn.catch(() => undefined);
    return turn;
  }

  // One request, tried a second time when the answer is busy or the
  // connection drops.
  async function get(url: string, headers: Record<string, string>, who: string): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let problem: string;
      let worthRetrying: boolean;
      try {
        const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (response.ok) return response;
        problem = `${who} answered with status ${response.status} for ${url}`;
        worthRetrying = response.status === 429 || response.status >= 500;
      } catch {
        problem = `${who} could not be reached for ${url}`;
        worthRetrying = true;
      }
      if (!worthRetrying || attempt === 2) throw new Error(problem);
      await wait(retryWaitMs);
    }
  }

  return {
    json<T>(url: string) {
      return inTurn(async () => {
        const response = await get(url, { "User-Agent": userAgent, Accept: "application/json" }, "The SEC");
        return (await response.json()) as T;
      });
    },

    text(url: string, maxBytes: number) {
      return inTurn(async () => {
        const response = await get(
          url,
          {
            "User-Agent": userAgent,
            // Ask for the plain file, not a compressed one, so it can be cut short.
            "Accept-Encoding": "identity",
            Range: `bytes=0-${maxBytes - 1}`,
          },
          "The SEC",
        );
        if (!response.body) throw new Error(`The SEC sent an empty answer for ${url}`);
        // Read piece by piece and stop once there is enough, even if the
        // server ignored the request for only part of the file.
        const reader = response.body.getReader();
        const pieces: Uint8Array[] = [];
        let total = 0;
        while (total < maxBytes) {
          const { done, value } = await reader.read();
          if (done) break;
          pieces.push(value);
          total += value.length;
        }
        await reader.cancel();
        return new TextDecoder().decode(Buffer.concat(pieces).subarray(0, maxBytes));
      });
    },

    async feed(url: string) {
      const response = await get(url, { "User-Agent": NEWSROOM_USER_AGENT }, "The newsroom feed");
      return response.text();
    },
  };
}

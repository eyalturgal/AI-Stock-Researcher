// Turn any error into a short message that is safe to show in public.
//
// The collector's log, its run records and the "Collector failed" issue are
// public (the repository is). Two kinds of error must not go there as they
// are: a failed database query, whose message holds the SQL and every value
// it was saving (a document's whole text, for example), and a connection
// problem, whose message can name the database's host or user. Both are cut
// down to their code. Our own messages (like "The SEC answered with status
// 503 for <address>") pass through, cut to a readable length.

const MAX_LENGTH = 300;

export function plainError(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, MAX_LENGTH);

  if (error.message.startsWith("Failed query:")) {
    const cause = error.cause as { code?: unknown } | undefined;
    return `The database refused a change (${typeof cause?.code === "string" ? cause.code : "no code"})`;
  }

  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && code.length > 0) return `A database or network problem (${code})`;

  return error.message.slice(0, MAX_LENGTH);
}

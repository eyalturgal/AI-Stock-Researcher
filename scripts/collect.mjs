// The collector (ROADMAP 5.4): saves what is new at the SEC and in the
// company's newsroom feed into the database, with no AI. GitHub runs it a
// few times a day (.github/workflows/collector.yml); you can run it too:
//   npm run collect
// In Claude's cloud workspace, with the internet setting in front:
//   NODE_USE_ENV_PROXY=1 npm run collect
//
// It needs two settings: DATABASE_URL (which database to save into) and
// SEC_USER_AGENT (the site name and contact email the SEC requires). On
// GitHub they are repository secrets; on your own computer they can live in
// .env.local. Neither is ever printed: GitHub's logs are public.
//
// What it prints: how many things each part added, and any problem. It ends
// with exit code 1 when anything failed, which makes GitHub open an issue.

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../src/db/schema.ts";
import { finishRun, startRun } from "../src/db/queries.ts";
import { createCollectStore } from "../src/db/collect-store.ts";
import { collect } from "../src/collect/collect.ts";
import { createFetcher } from "../src/collect/fetcher.ts";
import { plainError } from "../src/collect/errors.ts";
import { stockConfig } from "../src/config/stock.ts";

try {
  process.loadEnvFile(".env.local");
} catch {
  // No local settings file. That is normal on GitHub and in the cloud workspace.
}

const missing = ["DATABASE_URL", "SEC_USER_AGENT"].filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`The collector needs the ${missing.join(" and ")} setting${missing.length > 1 ? "s" : ""}.`);
  process.exit(1);
}

// Give up on a connection after 10 seconds and on a query after a minute, so
// a database that does not answer fails the run with a message instead of
// hanging until GitHub's 10-minute limit.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 2,
  connectionTimeoutMillis: 10_000,
  query_timeout: 60_000,
});
const db = drizzle({ client: pool, schema });

try {
  try {
    await pool.query("select 1 from collector_runs limit 1");
  } catch (error) {
    if (error?.code === "42P01") {
      console.error(
        "The collector's tables are missing. The next Vercel build creates them (or run npm run db:migrate).",
      );
      process.exitCode = 1;
    } else {
      throw error;
    }
  }

  if (process.exitCode !== 1) {
    const startedAt = new Date();
    const runId = await startRun(db, startedAt);
    const { counts, errors } = await collect(
      {
        fetcher: createFetcher({ userAgent: process.env.SEC_USER_AGENT }),
        store: createCollectStore(db),
        now: startedAt,
      },
      {
        company: { cik: stockConfig.cik, feedUrl: stockConfig.newsroom.feedUrl },
        peers: stockConfig.peers.map((peer) => ({ cik: peer.cik, name: peer.name })),
      },
    );
    await finishRun(db, runId, {
      finishedAt: new Date(),
      ok: errors.length === 0,
      counts,
      error: errors.length > 0 ? errors.join("\n") : null,
    });

    const seconds = ((Date.now() - startedAt.getTime()) / 1000).toFixed(0);
    console.log(`Collection ${runId}, ${seconds} seconds:`);
    console.log(`  company filings added: ${counts.companyFilings}`);
    console.log(`  document texts saved: ${counts.documents}`);
    console.log(`  peer filings added: ${counts.peerFilings}`);
    console.log(`  peer filing details read: ${counts.peerDetails}`);
    console.log(`  newsroom items in the feed: ${counts.announcements}`);
    console.log(`  failures: ${counts.failures}`);
    for (const message of errors) console.log(`Problem: ${message}`);
    if (errors.length > 0) process.exitCode = 1;
  }
} catch (error) {
  // A database problem: say what kind, never the connection details or data.
  console.error(`The collector stopped: ${plainError(error)}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}

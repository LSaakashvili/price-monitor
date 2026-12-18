import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { Config } from "../config.js";
import * as schema from "./schema.js";

// Two ways to reach PostgreSQL behind one type:
//  - DATABASE_URL set   → a normal PostgreSQL server through node-postgres (production)
//  - DATABASE_URL empty → PGlite, a full PostgreSQL build running in-process and stored
//                         in DATA_DIR, so local development needs no database install.
// Both speak the same SQL, so the rest of the code doesn't care which one it got.

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type Connection = {
  db: Database;
  kind: "postgres" | "pglite";
  close: () => Promise<void>;
};

// Migrations live in /drizzle at the project root. This file sits two levels below it when run
// from source (src/db) and three when compiled (dist/src/db), so check both.
const here = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = [resolve(here, "../../drizzle"), resolve(here, "../../../drizzle")].find((dir) => existsSync(dir)) ?? resolve("drizzle");

export async function connect(config: Config): Promise<Connection> {
  if (config.databaseUrl) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const pool = new Pool({ connectionString: config.databaseUrl, max: 5 });
    return { db: drizzle(pool, { schema }) as unknown as Database, kind: "postgres", close: () => pool.end() };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const dir = resolve(config.dataDir, "pglite");
  mkdirSync(dir, { recursive: true });
  const unlock = lockDataDir(dir);
  const client = new PGlite(dir);
  return {
    db: drizzle(client, { schema }) as unknown as Database,
    kind: "pglite",
    close: () => client.close().finally(unlock),
  };
}

/**
 * PGlite is a single-process database: two processes writing the same folder corrupt it.
 * A pid file next to the data makes a second process (say `npm run scrape` while the
 * server is up) fail with a clear message instead. A lock left by a crashed process is
 * ignored, since its pid is no longer running.
 */
function lockDataDir(dir: string) {
  const file = resolve(dir, "../pglite.lock");
  const holder = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
  if (holder && holder !== process.pid && isRunning(holder)) {
    throw new Error(
      `The database in ${dir} is open in another process (pid ${holder}). The embedded database can only be used by one process at a time: ` +
        "stop the other one, use the dashboard's Run now instead of the CLI, or set DATABASE_URL to use a PostgreSQL server.",
    );
  }
  writeFileSync(file, String(process.pid));

  const unlock = () => {
    try {
      if (readFileSync(file, "utf8") === String(process.pid)) unlinkSync(file);
    } catch {
      // Already gone.
    }
  };
  process.once("exit", unlock);
  return unlock;
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Brings the database schema up to date. Safe to run on every start. */
export async function migrate(connection: Connection) {
  if (connection.kind === "postgres") {
    const { migrate: run } = await import("drizzle-orm/node-postgres/migrator");
    await run(connection.db as never, { migrationsFolder });
  } else {
    const { migrate: run } = await import("drizzle-orm/pglite/migrator");
    await run(connection.db as never, { migrationsFolder });
  }
}

import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

/** Embedded Postgres, for local development and tests. */
export async function openLocalDb(dataDir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (dataDir) {
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.dirname(dataDir), { recursive: true });
  }
  const db = drizzle(new PGlite(dataDir), { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db as unknown as Db;
}

async function openHostedDb(url: string): Promise<Db> {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  return drizzle(new Pool({ connectionString: url, max: 5 }), { schema }) as unknown as Db;
}

const cache = globalThis as unknown as { appDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  if (!cache.appDb) {
    const url = process.env.DATABASE_URL;
    if (!url && process.env.VERCEL) throw new Error("DATABASE_URL is not set.");
    cache.appDb = url ? openHostedDb(url) : openLocalDb(path.join(process.cwd(), ".data/pglite"));
  }
  return cache.appDb;
}

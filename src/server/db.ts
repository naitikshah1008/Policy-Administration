import path from "node:path";
import { rootCertificates } from "node:tls";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { SUPABASE_ROOT_CA } from "./supabase-ca";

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

/** Encrypted, and checked against a known certificate, for any database not on this machine. */
export function hostedConnection(databaseUrl: string) {
  const url = new URL(databaseUrl);
  // A sslmode in the address would silently replace the settings below.
  url.searchParams.delete("sslmode");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return {
    connectionString: url.toString(),
    ssl: local ? false : { ca: [...rootCertificates, SUPABASE_ROOT_CA] },
  };
}

async function openHostedDb(url: string): Promise<Db> {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  return drizzle(new Pool({ ...hostedConnection(url), max: 5 }), { schema }) as unknown as Db;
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

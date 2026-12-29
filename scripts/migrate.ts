import "./env";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { hostedConnection } from "../src/server/db";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL. The local database migrates itself.");
const pool = new Pool(hostedConnection(url));
await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
await pool.end();
console.log("Database is up to date.");

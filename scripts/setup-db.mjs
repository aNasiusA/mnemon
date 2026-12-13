// Creates (or upgrades) the memories table. Add --sync-role to grant the Obsidian sync login.
import fs from "node:fs";
import pg from "pg";
import { readEnv } from "./env.mjs";

const env = readEnv();
const url = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL_UNPOOLED missing from .env.local"); process.exit(1); }

const db = new pg.Client({ connectionString: url.replace("sslmode=require", "sslmode=verify-full") });
await db.connect();
await db.query(fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
console.log("✓ memories table ready");
if (process.argv.includes("--sync-role")) {
  await db.query(fs.readFileSync(new URL("../db/sync-role.sql", import.meta.url), "utf8"));
  console.log("✓ memory_sync role granted access");
}
const { rows } = await db.query("SELECT count(*)::int AS n FROM memories WHERE archived_at IS NULL");
console.log(`  ${rows[0].n} memories stored`);
await db.end();

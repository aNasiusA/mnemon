// Adds a random MEMORY_API_KEY to .env.local (once). The key is what every AI tool sends to prove it's you.
import fs from "node:fs";
import crypto from "node:crypto";
import { ENV_FILE, readEnv } from "./env.mjs";

if (readEnv().MEMORY_API_KEY) {
  console.log("MEMORY_API_KEY already exists in .env.local; leaving it alone.");
} else {
  fs.appendFileSync(ENV_FILE, `\nMEMORY_API_KEY=${crypto.randomBytes(32).toString("hex")}\n`);
  fs.chmodSync(ENV_FILE, 0o600);
  console.log("✓ Added MEMORY_API_KEY to .env.local (keep it secret; never commit it).");
}

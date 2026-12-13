// Adds a random MEMORY_API_KEY to .env.local (once). The key is what every AI tool sends to prove it's you.
// `npm run keygen -- --rotate` replaces an existing key: deploy afterwards and reconnect your tools (README, "Rotating your key").
import fs from "node:fs";
import crypto from "node:crypto";
import { ENV_FILE, readEnv } from "./env.mjs";

const rotate = process.argv.includes("--rotate");
const key = crypto.randomBytes(32).toString("hex");

if (!readEnv().MEMORY_API_KEY) {
  fs.appendFileSync(ENV_FILE, `\nMEMORY_API_KEY=${key}\n`);
  fs.chmodSync(ENV_FILE, 0o600);
  console.log("✓ Added MEMORY_API_KEY to .env.local (keep it secret; never commit it).");
} else if (!rotate) {
  console.log("MEMORY_API_KEY already exists in .env.local; leaving it alone.");
  console.log("To replace it with a new one, run: npm run keygen -- --rotate");
} else {
  const lines = fs.readFileSync(ENV_FILE, "utf8").split("\n");
  fs.writeFileSync(ENV_FILE, lines.map((l) => (/^MEMORY_API_KEY=/.test(l) ? `MEMORY_API_KEY=${key}` : l)).join("\n"));
  fs.chmodSync(ENV_FILE, 0o600);
  console.log("✓ Replaced MEMORY_API_KEY in .env.local. The old key keeps working until you deploy.");
  console.log("  Next: npm run deploy, then reconnect your tools (README, \"Rotating your key\").");
}

// Tiny .env.local reader shared by the scripts (no dependency on dotenv).
import fs from "node:fs";
import { fileURLToPath } from "node:url";
export const ENV_FILE = fileURLToPath(new URL("../.env.local", import.meta.url));
export function readEnv() {
  if (!fs.existsSync(ENV_FILE)) {
    console.error("No .env.local yet. Run `neon link` first (see README, step 2).");
    process.exit(1);
  }
  return Object.fromEntries(
    fs.readFileSync(ENV_FILE, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]),
  );
}

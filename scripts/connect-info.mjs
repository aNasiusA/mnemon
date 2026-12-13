// Prints the server URL and ready-to-paste client settings. Output contains your secret key: don't share it.
import { execSync } from "node:child_process";
import { readEnv } from "./env.mjs";

const key = readEnv().MEMORY_API_KEY;
if (!key) { console.error("No MEMORY_API_KEY yet. Run `npm run keygen`."); process.exit(1); }
let base;
try {
  base = JSON.parse(execSync("neon functions get memory -o json", { encoding: "utf8" })).invocation_url;
} catch {
  console.error("Couldn't find the deployed function. Run `npm run deploy` first."); process.exit(1);
}
const url = new URL("mcp", base.endsWith("/") ? base : base + "/").toString();
console.log(`
Server URL:   ${url}

Claude Code:
  claude mcp add --transport http --scope user ai-memory ${url} --header "Authorization: Bearer ${key}"

Clients that accept a header (Cursor, Windsurf, VS Code, ...):
  URL ${url}   Header  Authorization: Bearer ${key}

Clients that only take a URL (claude.ai custom connector, ...):
  ${url}?key=${key}

⚠️  This output contains your secret key. Treat it like a password.
`);

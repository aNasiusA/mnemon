// Context benchmark: how much text OwnMind puts into an AI's context, and whether the right memories are in it.
// Runs the server from src/ in-process against your database (read-only tools only), so it measures the code
// on disk, not what is deployed.
//
//   npm run bench                 run, save as bench/results/latest.json, compare with baseline.json
//   npm run bench -- --save NAME  also save as bench/results/NAME.json (use "baseline" for the first run)
//   npm run bench -- --vs NAME    compare with another saved run
//
// Scenarios come from bench/scenarios.local.json (git-ignored: it names your memories), else the example file.
// Each scenario is one chat start, played the way the server's instructions tell an AI to:
//   get_profile(context), then recall(query) for each query (a query can be { "q": ..., "alt": [...] } to pass
//   other phrasings when the server's recall takes alternatives), then get_memory for the expected memories it found
//   only as pointers, if the server has a get_memory tool.
// Tokens are estimated as characters / 4: rough, but the same every run, which is what a comparison needs.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { readEnv } from "../scripts/env.mjs";

Object.assign(process.env, readEnv());
const { default: app } = await import("../src/index.ts");

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const flag = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const scenarioFile = fs.existsSync(here("scenarios.local.json")) ? "scenarios.local.json" : "scenarios.example.json";
const scenarios = JSON.parse(fs.readFileSync(here(scenarioFile), "utf8"));

let rpcId = 0;
async function rpc(method, params = {}) {
  const res = await app.fetch(new Request("http://bench/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${process.env.MEMORY_API_KEY}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  }));
  const raw = await res.text();
  const data = raw.match(/^data: (.*)$/m);
  const msg = JSON.parse(data ? data[1] : raw);
  if (msg.error) throw new Error(`${method}: ${msg.error.message}`);
  return msg.result;
}
const call = async (name, args) =>
  (await rpc("tools/call", { name, arguments: args })).content.filter((c) => c.type === "text").map((c) => c.text).join("\n");

const tokens = (s) => Math.ceil(s.length / 4);
const idsIn = (s) => new Set([...s.matchAll(/#(\d+)\b/g)].map((m) => m[1]));

// What every chat pays before any memory is read: the instructions and the tool list.
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "bench", version: "1" } });
const tools = (await rpc("tools/list")).tools;
const toolNames = tools.map((t) => t.name);
const recallTakesAlternatives = !!tools.find((t) => t.name === "recall")?.inputSchema?.properties?.alternatives;
const fixed = tokens((init.instructions ?? "") + JSON.stringify(tools));

const rows = [];
for (const s of scenarios) {
  const profile = await call("get_profile", s.context ? { context: s.context } : {});
  const recalls = [];
  for (const entry of s.queries ?? []) {
    const { q, alt } = typeof entry === "string" ? { q: entry, alt: [] } : entry;
    const args = { query: q };
    if (alt?.length && recallTakesAlternatives) args.alternatives = alt;
    recalls.push(await call("recall", args));
  }
  const seen = idsIn([profile, ...recalls].join("\n"));
  const bySearch = idsIn(recalls.join("\n"));
  const gold = (s.expect ?? []).map(String);
  const found = gold.filter((id) => seen.has(id));

  // A pointer is not an answer: open the expected memories the AI found, as it would.
  let open = "";
  if (toolNames.includes("get_memory") && found.length) open = await call("get_memory", { ids: found.map(Number) });

  const t = { profile: tokens(profile), recall: tokens(recalls.join("\n")), open: tokens(open) };
  rows.push({
    name: s.name, ...t, total: fixed + t.profile + t.recall + t.open,
    found: found.length, expected: gold.length, searched: gold.filter((id) => bySearch.has(id)).length, missed: gold.filter((id) => !seen.has(id)),
  });
}

// The memory count, so a comparison can say when the data changed between runs.
const { default: pg } = await import("pg");
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM memories WHERE archived_at IS NULL");
await db.end();
const result = { at: new Date().toISOString(), memories: n, scenarios: scenarioFile, tools: toolNames, fixed, rows };

// ---- save
fs.mkdirSync(here("results"), { recursive: true });
const save = (name) => fs.writeFileSync(here(`results/${name}.json`), JSON.stringify(result, null, 2));
save("latest");
if (flag("--save")) save(flag("--save"));

// ---- report
const vsName = flag("--vs") ?? "baseline";
const vsFile = here(`results/${vsName}.json`);
const vs = fs.existsSync(vsFile) && flag("--save") !== vsName ? JSON.parse(fs.readFileSync(vsFile, "utf8")) : null;
const delta = (now, then) => {
  if (then === undefined) return "";
  const pct = then ? Math.round(((now - then) / then) * 100) : 0;
  return ` (${pct > 0 ? "+" : ""}${pct}%)`;
};
const pad = (v, w) => String(v).padEnd(w);

console.log(`\nOwnMind context benchmark  ·  ${n} memories  ·  ${scenarioFile}  ·  ~tokens (chars/4)`);
console.log(`Fixed per chat (instructions + ${toolNames.length} tools): ${fixed}${delta(fixed, vs?.fixed)}\n`);
console.log(pad("scenario", 22) + pad("profile", 16) + pad("recall", 16) + pad("open", 8) + pad("total", 18) + pad("by recall", 14) + "expected found");
let sum = 0, sumVs = 0, hit = 0, all = 0, hitVs = 0, srch = 0, srchVs = 0;
for (const r of rows) {
  const o = vs?.rows.find((x) => x.name === r.name);
  sum += r.total; hit += r.found; all += r.expected; srch += r.searched;
  if (o) { sumVs += o.total; hitVs += o.found; srchVs += o.searched ?? NaN; }
  const miss = r.missed.length ? `  missed #${r.missed.join(" #")}` : "";
  console.log(
    pad(r.name, 22) + pad(r.profile + delta(r.profile, o?.profile), 16) + pad(r.recall + delta(r.recall, o?.recall), 16) +
    pad(r.open, 8) + pad(r.total + delta(r.total, o?.total), 18) +
    pad(`${r.searched}/${r.expected}${o?.searched !== undefined ? ` (was ${o.searched})` : ""}`, 14) + `${r.found}/${r.expected}${o ? ` (was ${o.found})` : ""}${miss}`,
  );
}
console.log(`\nTotal ${sum}${vs ? delta(sum, sumVs) : ""}  ·  expected memories found ${hit}/${all}${vs ? ` (was ${hitVs})` : ""}` +
  `  ·  found by recall alone ${srch}/${all}${vs && !Number.isNaN(srchVs) ? ` (was ${srchVs})` : ""}`);
if (vs) {
  console.log(`Compared with "${vsName}" from ${vs.at.slice(0, 16).replace("T", " ")}`);
  if (vs.memories !== n) console.log(`Note: memory count changed (${vs.memories} -> ${n}), so part of any change is the data, not the code.`);
} else if (!flag("--save")) console.log(`No "${vsName}" run to compare with yet: run with --save baseline first.`);
process.exit(0);

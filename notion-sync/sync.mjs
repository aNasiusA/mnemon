#!/usr/bin/env node
// Two-way sync between the OwnMind Postgres table and a Notion database.
//
//   database → Notion: new/changed memories become rows (pages); forgotten ones go to Notion's trash
//   Notion → database: edited rows update their memory; new rows become memories; deleted rows are forgotten
//
// The database stays the source of truth for cloud tools. Each Notion row carries its memory id in
// the "OwnMind ID" property. When both sides changed since the last sync, the Notion edit wins
// (it's the deliberate, manual one).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const CATEGORIES = ["user", "preference", "feedback", "project", "reference", "fact"];
const P = {          // Notion property names
  name: "Name", memory: "Memory", category: "Category", tags: "Tags",
  importance: "Importance", source: "Source", id: "OwnMind ID", updated: "Updated",
};
const SCHEMA = {
  [P.memory]: { rich_text: {} },
  [P.category]: { select: { options: CATEGORIES.map((name) => ({ name })) } },
  [P.tags]: { multi_select: {} },
  [P.importance]: { number: { format: "number" } },
  [P.source]: { rich_text: {} },
  [P.id]: { number: { format: "number" } },
  [P.updated]: { date: {} },
};

// ---------- helpers
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const normTags = (t) => (t ?? []).map((x) => String(x).replace(/^#/, "").trim().toLowerCase()).filter(Boolean);
export const semHash = (m) =>
  sha(JSON.stringify([m.content.trim(), m.category, [...m.tags].sort(), Number(m.importance), m.title ?? null]));
const iso = (d) => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

export function autoTitle(content, id) {
  let t = content.replace(/[\n\r]+/g, " ").replace(/\s+/g, " ").trim();
  if (t.length > 60) t = t.slice(0, 60).replace(/\s+\S*$/, "");
  return t.replace(/[.,;\s]+$/, "") || `Memory ${id}`;
}

const text = (arr) => (arr ?? []).map((r) => r.plain_text ?? r.text?.content ?? "").join("");
function richText(s) {             // Notion caps one text object at 2000 characters and 100 objects
  const out = [];
  for (let i = 0; i < s.length && out.length < 100; i += 2000) out.push({ type: "text", text: { content: s.slice(i, i + 2000) } });
  return out;
}

// Read one Notion page into memory fields. `autoName` is the name the sync generated for this
// memory, so an untouched generated name is not saved back as a title.
export function parsePage(page, autoName) {
  const pr = page.properties ?? {};
  const name = text(pr[P.name]?.title).trim();
  const cat = pr[P.category]?.select?.name;
  const imp = Number(pr[P.importance]?.number);
  return {
    pageId: page.id,
    memId: pr[P.id]?.number != null ? String(pr[P.id].number) : null,
    content: text(pr[P.memory]?.rich_text).trim(),
    category: CATEGORIES.includes(cat) ? cat : "fact",
    tags: normTags((pr[P.tags]?.multi_select ?? []).map((o) => o.name)),
    importance: Number.isFinite(imp) && imp > 0 ? Math.min(5, Math.max(1, Math.round(imp))) : 3,
    title: !name || name === autoName ? null : name,
  };
}

export function properties(row) {
  const name = row.title || autoTitle(row.content, row.id);
  return {
    name,
    props: {
      [P.name]: { title: richText(name) },
      [P.memory]: { rich_text: richText(row.content.trim()) },
      [P.category]: { select: { name: row.category } },
      [P.tags]: { multi_select: row.tags.map((t) => ({ name: t.replace(/,/g, " ").slice(0, 100) })) },
      [P.importance]: { number: Number(row.importance) },
      [P.source]: { rich_text: richText(row.source ?? "") },
      [P.id]: { number: Number(row.id) },
      [P.updated]: { date: { start: iso(row.updated_at) } },
    },
  };
}

// ---------- Notion API client (rate-limited to ~3 requests/second, retries 429 and 5xx)
export function notionClient({ token, base = "https://api.notion.com/v1", version = "2022-06-28", gap = 340 }) {
  let last = 0;
  return async function call(method, p, body) {
    for (let attempt = 0; ; attempt++) {
      const wait = last + gap - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      const res = await fetch(base + p, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": version, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 5) {
        const after = Number(res.headers.get("retry-after")) || 2 ** attempt;
        await new Promise((r) => setTimeout(r, after * 1000));
        continue;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(`Notion ${method} ${p}: ${res.status} ${json.message ?? ""}`.trim());
        err.status = res.status;
        throw err;
      }
      return json;
    }
  };
}

// ---------- one sync run
export async function run({ db, notion, env, state, dry = false, log = console.log }) {
  state.pages ??= {};
  const stats = { pulled: 0, pushed: 0, created: 0, forgotten: 0, trashed: 0, conflicts: 0 };

  // ---- find or create the Notion database, and make sure it has every property
  let dbId = env.NOTION_DATABASE_ID || state.databaseId;
  if (!dbId) {
    if (!env.NOTION_PARENT_PAGE_ID) throw new Error("Set NOTION_PARENT_PAGE_ID (or NOTION_DATABASE_ID) in .env");
    if (dry) { log("[dry] would create the OwnMind database in Notion"); return stats; }
    const created = await notion("POST", "/databases", {
      parent: { type: "page_id", page_id: env.NOTION_PARENT_PAGE_ID },
      title: [{ type: "text", text: { content: "OwnMind" } }],
      properties: { [P.name]: { title: {} }, ...SCHEMA },
    });
    dbId = created.id;
    log(`created the OwnMind database in Notion (${dbId})`);
  } else {
    const info = await notion("GET", `/databases/${dbId}`);
    const missing = Object.fromEntries(Object.entries(SCHEMA).filter(([k]) => !info.properties?.[k]));
    const titleProp = Object.entries(info.properties ?? {}).find(([, v]) => v.type === "title")?.[0];
    if (titleProp && titleProp !== P.name) missing[titleProp] = { name: P.name };
    // Databases made before the rename have a "Mnemon ID" column: rename it so every row keeps its link.
    if (info.properties?.["Mnemon ID"] && !info.properties?.[P.id]) {
      delete missing[P.id];
      if (dry) P.id = "Mnemon ID";
      else missing["Mnemon ID"] = { name: P.id };
    }
    if (Object.keys(missing).length && !dry) await notion("PATCH", `/databases/${dbId}`, { properties: missing });
  }
  state.databaseId = dbId;

  // ---- read both sides
  const COLS = "id, title, content, category, tags, source, importance, created_at, updated_at, archived_at";
  const rows = new Map((await db.query(`SELECT ${COLS} FROM memories`)).rows.map((r) => [String(r.id), r]));

  const pages = [];
  for (let cursor; ;) {
    const res = await notion("POST", `/databases/${dbId}/query`, { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) });
    pages.push(...res.results.filter((p) => !p.archived && !p.in_trash));
    if (!res.has_more) break;
    cursor = res.next_cursor;
  }
  const byMem = new Map();   // memory id -> parsed page
  const newPages = [];
  for (const page of pages) {
    const idProp = page.properties?.[P.id]?.number;
    const st = idProp != null ? state.pages[String(idProp)] : null;
    const n = parsePage(page, st?.autoName);
    if (n.memId && !byMem.has(n.memId)) byMem.set(n.memId, n);
    else newPages.push(n);     // no id yet, or a duplicated row: becomes its own memory
  }

  const save = (id, row, pageId, autoName) =>
    (state.pages[id] = { pageId, hash: semHash(row), dbUpdated: iso(row.updated_at), archived: !!row.archived_at, autoName });

  // ---- safety: if lots of synced rows vanished at once, don't treat it as deletions
  const known = Object.keys(state.pages);
  const missing = known.filter((id) => !byMem.has(id));
  const massVanish = known.length >= 6 && missing.length > known.length * 0.3;
  if (massVanish) log(`WARNING: ${missing.length}/${known.length} Notion rows missing; skipping deletions this run`);

  // ---- rows that carry a memory id
  for (const [id, n] of [...byMem]) {
    if (n.content.length < 3) continue;          // emptied / being edited: leave it alone
    const row = rows.get(id), st = state.pages[id];
    if (!row) { byMem.delete(id); newPages.push(n); continue; }   // id unknown to the database
    const h = semHash(n);
    const localChanged = st ? h !== st.hash : false;
    const dbChanged = st ? iso(row.updated_at) !== st.dbUpdated || (!!row.archived_at && !st.archived) : false;

    if (row.archived_at && st && !localChanged) {          // forgotten by an AI tool
      if (!dry) await notion("PATCH", `/pages/${n.pageId}`, { archived: true });
      else log("[dry] trash", id);
      delete state.pages[id]; byMem.delete(id); stats.trashed++; continue;
    }
    if (localChanged || (row.archived_at && !st)) {
      if (dbChanged && !row.archived_at) { stats.conflicts++; log(`conflict on #${id}: keeping the Notion version`); }
      if (dry) { log("[dry] save Notion edit to", id); continue; }
      const { rows: [r] } = await db.query(
        `UPDATE memories SET content=$2, category=$3, tags=$4, importance=$5, title=$6, source='notion',
                updated_at=now(), archived_at=NULL WHERE id=$1 RETURNING ${COLS}`,
        [id, n.content, n.category, n.tags, n.importance, n.title],
      );
      rows.set(id, r); stats.pushed++;
    } else if (dbChanged) {
      stats.pulled++;
    }
  }

  // ---- brand-new rows written in Notion
  for (const n of newPages) {
    if (n.content.length < 3) continue;
    if (dry) { log("[dry] create memory from Notion row", n.pageId); continue; }
    const { rows: [r] } = await db.query(
      `INSERT INTO memories (content, category, tags, importance, title, source)
       VALUES ($1,$2,$3,$4,$5,'notion') RETURNING ${COLS}`,
      [n.content, n.category, n.tags, n.importance, n.title],
    );
    const id = String(r.id);
    rows.set(id, r);
    byMem.set(id, { ...n, memId: id, fresh: true });
    stats.created++;
  }

  // ---- rows deleted in Notion → forget (archive) the memory
  if (!massVanish) {
    for (const id of missing) {
      const st = state.pages[id], row = rows.get(id);
      let gone = true;
      try {
        const page = await notion("GET", `/pages/${st.pageId}`);
        gone = !!(page.archived || page.in_trash);
        // still there but moved out of the database: stop tracking it, keep the memory
        if (!gone) { delete state.pages[id]; continue; }
      } catch (e) { if (e.status !== 404) throw e; }
      if (gone && row && !row.archived_at) {
        if (dry) { log("[dry] forget", id); continue; }
        await db.query(`UPDATE memories SET archived_at = now() WHERE id = $1`, [id]);
        row.archived_at = new Date();
        stats.forgotten++;
      }
      delete state.pages[id];
    }
  }

  // ---- write every active memory whose Notion row is missing or out of date
  const active = [...rows.values()].filter((r) => !r.archived_at).sort((a, b) => Number(a.id) - Number(b.id));
  for (const r of active) {
    const id = String(r.id), n = byMem.get(id);
    if (!n && state.pages[id]) continue;                  // tracked but not visible right now (mass-vanish run)
    if (n && n.content.length < 3) continue;
    const { name, props } = properties(r);
    const autoName = r.title ? undefined : name;
    // an untitled memory's row is current only if it still shows the name we generated for it
    const upToDate = n && !n.fresh && semHash(n) === semHash(r) && (r.title || state.pages[id]?.autoName === name);
    if (upToDate) { save(id, r, n.pageId, autoName); continue; }
    if (dry) { log(`[dry] ${n ? "update" : "add"} Notion row for`, id); continue; }
    if (n) {
      await notion("PATCH", `/pages/${n.pageId}`, { properties: props });
      if (!n.fresh && !state.pages[id]) stats.pulled++;
      save(id, r, n.pageId, autoName);
    } else {
      const page = await notion("POST", "/pages", { parent: { database_id: dbId }, properties: props });
      if (!state.pages[id]) stats.pulled++;
      save(id, r, page.id, autoName);
    }
  }
  return stats;
}

// ---------- command line
function loadEnv(file) {
  return Object.fromEntries(
    fs.readFileSync(file, "utf8").split("\n").filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
  );
}

async function cli() {
  const log = (...a) => console.log(new Date().toISOString(), ...a);
  const envFile = path.join(HERE, ".env");
  if (!fs.existsSync(envFile)) {
    console.error(`Missing ${envFile}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
  const env = loadEnv(envFile);
  for (const k of ["DATABASE_URL", "NOTION_TOKEN"]) if (!env[k]) throw new Error(`Set ${k} in .env`);
  const STATE_FILE = path.join(HERE, "state.json");
  const LOCK_FILE = path.join(HERE, "sync.lock");
  const dry = process.argv.includes("--dry-run");

  try { fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: "wx" }); }
  catch {
    const pid = Number(fs.readFileSync(LOCK_FILE, "utf8"));
    try { process.kill(pid, 0); log("another sync is running; skipping"); return; }
    catch { fs.writeFileSync(LOCK_FILE, String(process.pid)); }   // stale lock
  }
  const { default: pg } = await import("pg");
  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  try {
    await db.connect();
    const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {};
    const notion = notionClient({ token: env.NOTION_TOKEN, base: env.NOTION_API_BASE || undefined });
    const stats = await run({ db, notion, env, state, dry, log });
    if (!dry) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
    const changed = Object.entries(stats).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ");
    log(changed ? `synced: ${changed}` : "no changes");
  } finally {
    await db.end().catch(() => {});
    fs.rmSync(LOCK_FILE, { force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli().catch((e) => { console.log(new Date().toISOString(), "ERROR", e.message); process.exitCode = 1; });
}

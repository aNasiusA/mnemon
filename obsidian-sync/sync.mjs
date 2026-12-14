#!/usr/bin/env node
// Two-way sync between the OwnMind Postgres table and an Obsidian folder of .md notes.
//
//   database → vault: new/changed memories are written as notes; forgotten ones go to Obsidian's .trash
//   vault → database: edited notes update their memory; new notes become memories; deleted notes are forgotten
//
// The database stays the source of truth for cloud tools. Each note carries its memory `id` in
// frontmatter, so notes can be renamed or moved freely. When both sides changed since the last
// sync, the Obsidian edit wins (it's the deliberate, manual one).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import pg from "pg";
import YAML from "yaml";

const HERE = path.dirname(fileURLToPath(import.meta.url));
if (!fs.existsSync(path.join(HERE, ".env"))) {
  console.error(`Missing ${path.join(HERE, ".env")}. Copy .env.example to .env and fill it in.`);
  process.exit(1);
}
const env = Object.fromEntries(
  fs.readFileSync(path.join(HERE, ".env"), "utf8").split("\n")
    .filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const VAULT_DIR = env.VAULT_DIR;
const VAULT_ROOT = path.dirname(VAULT_DIR);
const STATE_FILE = path.join(HERE, "state.json");
const LOCK_FILE = path.join(HERE, "sync.lock");
const DRY = process.argv.includes("--dry-run");

const FOLDERS = {
  user: "About me", preference: "Preferences", feedback: "Rules for AI",
  project: "Projects", reference: "Reference", fact: "Facts",
};
const CATEGORY_OF_FOLDER = Object.fromEntries(Object.entries(FOLDERS).map(([c, f]) => [f.toLowerCase(), c]));
const MARKER = "%% ownmind: everything below this line is generated, edits here are not saved %%";
// Markers written by older versions, still recognised so their generated lines are never saved as memory text.
const OLD_MARKERS = [
  "%% mnemon: everything below this line is generated, edits here are not saved %%",
  "%% ai-memory: everything below this line is generated, edits here are not saved %%",
];

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- helpers
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const normTags = (t) =>
  (Array.isArray(t) ? t : typeof t === "string" ? t.split(/[,\s]+/) : [])
    .map((x) => String(x).replace(/^#/, "").trim().toLowerCase()).filter(Boolean);
const semHash = (m) =>
  sha(JSON.stringify([m.content.trim(), m.category, [...m.tags].sort(), Number(m.importance), m.title ?? null]));
const cleanName = (t) => String(t).replace(/[\\/:*?"<>|#^[\]\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
const iso = (d) => (d instanceof Date ? d.toISOString() : String(d));
const day = (d) => iso(d).slice(0, 10);

function title(content, id, taken, preferred) {
  if (preferred) {
    let name = cleanName(preferred);
    if (taken.has(name.toLowerCase())) name = `${name} (${id})`;
    taken.add(name.toLowerCase());
    return name;
  }
  let t = content.replace(/[\\/:*?"<>|#^[\]\n\r]+/g, " ").replace(/\s+/g, " ").trim();
  if (t.length > 60) t = t.slice(0, 60).replace(/\s+\S*$/, "");
  t = t.replace(/[.,;\s]+$/, "") || `Memory ${id}`;
  let name = t;
  if (taken.has(name.toLowerCase())) name = `${t} (${id})`;
  taken.add(name.toLowerCase());
  return name;
}

function parseNote(text) {
  let fm = {}, body = text;
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (m) {
    try { fm = YAML.parse(m[1]) ?? {}; } catch { fm = {}; }
    body = text.slice(m[0].length);
  }
  const cuts = [MARKER, ...OLD_MARKERS].map((m) => body.indexOf(m)).filter((i) => i >= 0);
  if (cuts.length) body = body.slice(0, Math.min(...cuts));
  return { fm, content: body.trim() };
}

function render(row, related) {
  const fm = {
    id: Number(row.id),
    ...(row.title ? { title: row.title } : {}),
    category: row.category,
    importance: row.importance,
    tags: row.tags,
    source: row.source,
    created: day(row.created_at),
    updated: day(row.updated_at),
  };
  let out = `---\n${YAML.stringify(fm)}---\n${row.content.trim()}\n`;
  if (related.length) out += `\n${MARKER}\nRelated: ${related.map((r) => `[[${r}]]`).join(" · ")}\n`;
  return out;
}

function walk(dir, out = { notes: [], evicted: new Set() }) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.name.startsWith(".")) {
      // iCloud "optimised storage" placeholder for a note that isn't downloaded right now
      const ev = e.name.match(/^\.(.+\.md)\.icloud$/);
      if (ev) out.evicted.add(path.join(dir, ev[1]));
      continue;
    }
    if (e.name.startsWith("_")) continue;            // _Overview.md etc. are not memories
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".md") && dir !== VAULT_DIR) out.notes.push(p);
  }
  return out;
}

function writeFile(p, text) {
  if (DRY) return log("[dry] write", path.relative(VAULT_DIR, p));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

function trash(p) {
  const dest = path.join(VAULT_ROOT, ".trash", path.basename(p));
  if (DRY) return log("[dry] trash", path.relative(VAULT_DIR, p));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(p, fs.existsSync(dest) ? dest.replace(/\.md$/, ` ${Date.now()}.md`) : dest);
}

// ---------- main
async function main() {
  if (!fs.existsSync(VAULT_ROOT)) throw new Error(`Vault not found: ${VAULT_ROOT}`);
  fs.mkdirSync(VAULT_DIR, { recursive: true });
  const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {};

  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  const COLS = "id, title, content, category, tags, source, importance, created_at, updated_at, archived_at";
  const rows = new Map(
    (await db.query(`SELECT ${COLS} FROM memories`)).rows.map((r) => [String(r.id), r]),
  );

  // ---- read the vault
  const { notes, evicted } = walk(VAULT_DIR);
  const files = new Map();  // id -> {path, ...parsed}
  const newNotes = [];
  for (const p of notes) {
    const { fm, content } = parseNote(fs.readFileSync(p, "utf8"));
    const folderCat = CATEGORY_OF_FOLDER[path.basename(path.dirname(p)).toLowerCase()];
    const category = FOLDERS[fm.category] ? fm.category : folderCat ?? "fact";
    const importance = Math.min(5, Math.max(1, parseInt(fm.importance, 10) || 3));
    const base = path.basename(p, ".md").replace(/ \(\d+\)$/, "");
    const note = { path: p, content, category, folderCat, importance, tags: normTags(fm.tags),
                   title: /^untitled( \d+)?$/i.test(base) ? null : base };
    const id = fm.id != null ? String(fm.id) : null;
    if (id && !files.has(id)) files.set(id, note);
    else newNotes.push(note);   // no id yet, or a duplicated note: becomes its own memory
  }

  const stats = { pulled: 0, pushed: 0, created: 0, forgotten: 0, trashed: 0, conflicts: 0 };
  const push = async (id, n) => {
    const { rows: [r] } = await db.query(
      `UPDATE memories SET content=$2, category=$3, tags=$4, importance=$5, title=$6, source='obsidian',
              updated_at=now(), archived_at=NULL
        WHERE id=$1 RETURNING ${COLS}`,
      [id, n.content, n.category, n.tags, n.importance, n.title],
    );
    rows.set(id, r);
    stats.pushed++;
    return r;
  };

  // ---- safety: if lots of previously-synced notes vanished at once (vault moved, iCloud hiccup),
  // don't treat it as deletions.
  const known = Object.keys(state);
  const missing = known.filter((id) => !files.has(id) && !evicted.has(state[id].path));
  const massVanish = known.length >= 6 && missing.length > known.length * 0.3;
  if (massVanish) log(`WARNING: ${missing.length}/${known.length} notes missing; skipping deletions this run`);

  // ---- notes that carry an id
  const skipWrite = new Set();
  for (const [id, n] of files) {
    if (n.content.length < 3) { skipWrite.add(id); continue; }   // being edited / emptied: leave it alone
    const row = rows.get(id), st = state[id];
    // dragged into another category folder in Obsidian: the folder wins
    if (st && n.path !== st.path && n.folderCat && n.folderCat !== n.category) n.category = n.folderCat;
    const h = semHash(n);
    if (!row) {                                  // id unknown to the database: treat as new
      newNotes.push(n); continue;
    }
    const rowH = semHash(row);
    const localChanged = st ? h !== st.hash : h !== rowH;
    const dbChanged = st ? iso(row.updated_at) !== st.dbUpdated || (!!row.archived_at && !st.archived) : false;

    if (row.archived_at && st && !localChanged) {          // forgotten by an AI tool
      trash(n.path); delete state[id]; stats.trashed++; continue;
    }
    if (localChanged || row.archived_at) {
      if (dbChanged && !row.archived_at) { stats.conflicts++; log(`conflict on #${id}: keeping the Obsidian version`); }
      if (!DRY) await push(id, n);
    } else if (dbChanged) {
      stats.pulled++;
    }
    state[id] = { hash: semHash(rows.get(id)), dbUpdated: iso(rows.get(id).updated_at), path: n.path };
  }

  // ---- brand-new notes written in Obsidian
  for (const n of newNotes) {
    if (n.content.length < 3) continue;
    if (DRY) { log("[dry] create from", path.relative(VAULT_DIR, n.path)); continue; }
    const { rows: [r] } = await db.query(
      `INSERT INTO memories (content, category, tags, importance, title, source)
       VALUES ($1,$2,$3,$4,$5,'obsidian') RETURNING ${COLS}`,
      [n.content, n.category, n.tags, n.importance, n.title],
    );
    rows.set(String(r.id), r);
    files.set(String(r.id), n);
    state[String(r.id)] = { hash: semHash(r), dbUpdated: iso(r.updated_at), path: n.path };
    stats.created++;
  }

  // ---- notes deleted in Obsidian → forget (archive) the memory
  if (!massVanish) {
    for (const id of missing) {
      const row = rows.get(id);
      if (row && !row.archived_at && !DRY) {
        await db.query(`UPDATE memories SET archived_at = now() WHERE id = $1`, [id]);
        row.archived_at = new Date();   // so it isn't written back below
        stats.forgotten++;
      }
      delete state[id];
    }
  }

  // ---- decide every active memory's note path (keep existing names; name new ones from content)
  const active = [...rows.values()].filter((r) => !r.archived_at).sort((a, b) => Number(a.id) - Number(b.id));
  const taken = new Set();
  const target = new Map();
  for (const r of active) {
    const id = String(r.id), f = files.get(id);
    if (f && !evicted.has(f.path)) {
      // follow title and category changes made by AI tools by renaming / moving the note
      const cur = path.basename(f.path, ".md");
      const name = r.title && cleanName(r.title) !== cur.replace(/ \(\d+\)$/, "") ? cleanName(r.title) : cur;
      taken.add(name.toLowerCase());
      const inRightFolder = CATEGORY_OF_FOLDER[path.basename(path.dirname(f.path)).toLowerCase()] === r.category;
      target.set(id, inRightFolder && name === cur ? f.path : path.join(VAULT_DIR, FOLDERS[r.category], `${name}.md`));
    }
  }
  for (const r of active) {
    const id = String(r.id);
    if (target.has(id)) continue;
    if (state[id] && evicted.has(state[id].path)) continue;   // offloaded by iCloud: leave it
    target.set(id, path.join(VAULT_DIR, FOLDERS[r.category], `${title(r.content, id, taken, r.title)}.md`));
  }

  // ---- related links: other memories sharing the rarest tags
  const tagFreq = {};
  for (const r of active) for (const t of r.tags) tagFreq[t] = (tagFreq[t] ?? 0) + 1;
  const relatedOf = (r) =>
    active.filter((o) => o.id !== r.id && target.has(String(o.id)))
      .map((o) => ({ o, s: o.tags.filter((t) => r.tags.includes(t)).reduce((a, t) => a + 1 / Math.log2(1 + tagFreq[t]), 0) }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 5)
      .map((x) => path.basename(target.get(String(x.o.id)), ".md"));

  // ---- write notes whose rendered text differs from what's on disk
  for (const r of active) {
    const id = String(r.id), p = target.get(id);
    if (!p || skipWrite.has(id)) continue;
    const text = render(r, relatedOf(r));
    const old = files.get(id)?.path;
    if (old && old !== p) { if (!DRY) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.renameSync(old, p); } }
    const cur = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
    if (cur !== text) {
      if (cur === null && !state[id]) stats.pulled++;
      writeFile(p, text);
    }
    state[id] = { hash: semHash(r), dbUpdated: iso(r.updated_at), path: p, archived: false };
  }

  // ---- overview page (written once; yours to edit afterwards)
  const overview = path.join(VAULT_DIR, "_Overview.md");
  if (!fs.existsSync(overview) && !DRY) {
    writeFile(overview, [
      "# OwnMind", "",
      "Everything your AI tools remember about you, synced every 5 minutes with your OwnMind server.",
      "Edit a note to correct a memory, delete it to make every tool forget it, or add a note in a folder to teach them something new.", "",
      ...Object.values(FOLDERS).map((f) => [
        `## ${f}`, "```dataview",
        `TABLE WITHOUT ID file.link AS Memory, importance AS Imp, tags AS Tags, source AS From, updated AS Updated`,
        `FROM "${path.basename(VAULT_DIR)}/${f}"`, "SORT importance DESC, updated DESC", "```", "",
      ].join("\n")),
    ].join("\n"));
  }

  if (!DRY) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
  await db.end();
  const changed = Object.entries(stats).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ");
  log(changed ? `synced: ${changed}` : "no changes");
}

// one run at a time
try { fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: "wx" }); }
catch {
  const pid = Number(fs.readFileSync(LOCK_FILE, "utf8"));
  try { process.kill(pid, 0); log("another sync is running; skipping"); process.exit(0); }
  catch { fs.writeFileSync(LOCK_FILE, String(process.pid)); }  // stale lock
}
main()
  .catch((e) => { log("ERROR", e.message); process.exitCode = 1; })
  .finally(() => fs.rmSync(LOCK_FILE, { force: true }));

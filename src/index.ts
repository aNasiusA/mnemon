// OwnMind: one long-term memory MCP server every AI tool can read from and write to.
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { Pool } from "pg";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { attachDatabasePool } from "@neon/functions";
import { createUi } from "./ui/index.ts";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
attachDatabasePool(pool);

const CATEGORIES = ["user", "preference", "feedback", "project", "reference", "fact"] as const;
// Tags are searched, so synonyms in them let a search find a memory without sharing its words.
const TAGS_HINT = "Lowercase topics plus 2-4 search words the text lacks, e.g. ['fitness','workout','gym'].";
const COLS = "id, title, content, category, tags, source, importance, created_at, updated_at";

type Row = {
  id: string; title: string | null; content: string; category: string; tags: string[]; source: string;
  importance: number; created_at: Date; updated_at: Date; score?: number;
};

const fmt = (r: Row) =>
  `#${r.id}${r.title ? ` "${r.title}"` : ""} [${r.category}${r.tags.length ? ` · ${r.tags.join(", ")}` : ""}] (imp ${r.importance}, from ${r.source}, ${r.updated_at.toISOString().slice(0, 10)})\n${r.content}`;

// A pointer: enough to tell whether a memory matters, not the memory itself. get_memory has the full text.
const SNIPPET = 110;
const snippet = (s: string) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length <= SNIPPET ? flat : flat.slice(0, SNIPPET).replace(/\s+\S*$/, "") + "…";
};
const pointer = (r: Row) =>
  `#${r.id} ${r.title ?? ""} [${r.category}, ${r.updated_at.toISOString().slice(0, 10)}]: ${snippet(r.content)}`;

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const list = (rows: Row[], empty: string) => text(rows.length ? rows.map(fmt).join("\n\n") : empty);
const pointers = (rows: Row[], empty: string) =>
  text(rows.length ? rows.map(pointer).join("\n") + "\n\nCall get_memory with the ids you need to read them in full." : empty);

// Full-text search first; fall back to fuzzy (trigram) matching so typos and partial words still hit
// (unless fuzzy is false).
async function search(query: string, opts: { category?: string; tags?: string[]; limit: number; fuzzy?: boolean }) {
  const params: unknown[] = [query, opts.limit];
  let filter = "archived_at IS NULL";
  if (opts.category) { params.push(opts.category); filter += ` AND category = $${params.length}`; }
  if (opts.tags?.length) { params.push(opts.tags); filter += ` AND tags && $${params.length}`; }

  const { rows } = await pool.query<Row>(
    // Tags are indexed unstemmed ('simple'), so they need an unstemmed query too: 'salary' stems to 'salari'
    // and would never match the tag 'salary' otherwise.
    `WITH q AS (SELECT websearch_to_tsquery('english', $1) AS ts, websearch_to_tsquery('simple', $1) AS raw)
     SELECT ${COLS},
            greatest(ts_rank(search, q.ts), ts_rank(search, q.raw)) * 2 + similarity(content, $1) + importance * 0.05 AS score
       FROM memories, q
      WHERE ${filter} AND (search @@ q.ts OR search @@ q.raw OR content % $1 OR content ILIKE '%' || $1 || '%' OR title ILIKE '%' || $1 || '%')
      ORDER BY score DESC
      LIMIT $2`,
    params,
  );
  if (rows.length || opts.fuzzy === false) return rows;

  // Nothing matched as a phrase: score each word on its own, fuzzily, so one typo or one
  // matching word is enough ("cofee order" still finds "...flat white coffee...").
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 12);
  if (!words.length) return [];
  params[0] = words;
  const { rows: loose } = await pool.query<Row>(
    `SELECT ${COLS}, s.score + importance * 0.05 AS score
       FROM memories,
            LATERAL (SELECT sum(ws) AS score, max(ws) AS best
                       FROM (SELECT word_similarity(w, coalesce(title, '') || ' ' || content || ' ' || tags_text(tags)) AS ws
                               FROM unnest($1::text[]) AS w) x) s
      WHERE ${filter} AND s.best >= 0.6
      ORDER BY score DESC
      LIMIT $2`,
    params,
  );
  return loose;
}

// Search by meaning without an embedding API: the AI calling recall passes other phrasings and synonyms,
// each is searched, and the best score per memory wins. Fuzzy matching only runs if no phrasing matched,
// so one typo-tolerant guess can't crowd out real matches.
async function searchAll(queries: string[], opts: { category?: string; tags?: string[]; limit: number }) {
  const merge = (lists: Row[][]) => {
    const best = new Map<string, Row>();
    for (const r of lists.flat()) if ((best.get(r.id)?.score ?? -1) < (r.score ?? 0)) best.set(r.id, r);
    const ranked = [...best.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    // Drop weak tail matches (e.g. "git" inside "digital"): anything under 40% of the best score.
    const floor = (ranked[0]?.score ?? 0) * 0.4;
    return ranked.filter((r) => (r.score ?? 0) >= floor).slice(0, opts.limit);
  };
  const strict = merge(await Promise.all(queries.map((q) => search(q, { ...opts, fuzzy: false }))));
  if (strict.length) return strict;
  return merge(await Promise.all(queries.map((q) => search(q, opts))));
}

// get_profile is loaded into every chat, so it only sends in full what every chat needs:
//   rules:    feedback of importance 4-5 and preferences of importance 5, in full, always;
//             lower-importance feedback (usually about one topic) in full only when the context matches it
//   core:     other importance-5 facts, as pointers
//   relevant: other memories that match the chat's context, as pointers (get_memory has the text)
//   titles:   the rest of who the user is and what they like, as titles only
// Each layer has a character budget; what doesn't fit moves down to titles.
const PROFILE = { rulesChars: 5000, coreChars: 1000, relevantChars: 1500, relevantMax: 6, contextChars: 300, minScore: 0.6 };

const isRule = (r: Row) => r.category === "feedback" || (r.category === "preference" && r.importance >= 5);
const alwaysApplies = (r: Row) => isRule(r) && r.importance >= 4;

// Words that say what kind of task a chat is, not what it is about, so they match the wrong memories.
// (Postgres already ignores English words like "the" and "for".)
const TASK_WORDS = new Set((
  "help please want need make build create write draft fix review explain check update add get fetch fetching find show " +
  "tell plan work working thing things stuff project projects chat this that with from about " +
  "how what why when where can could would should my our your use using new some any " +
  "for the and are was but not you all has have had its into than then also just much many very more most"
).split(" "));
// "works" and "fixing" are task words too: check the word without a common ending as well.
const isTaskWord = (w: string) => TASK_WORDS.has(w) || TASK_WORDS.has(w.replace(/(ing|ed|es|s)$/, ""));

const compact = (r: Row) => `#${r.id}${r.title ? ` ${r.title}` : ""}: ${r.content.trim()}`;
const titleOf = (r: Row) => `#${r.id} ${r.title ?? r.content.slice(0, 40).trim() + "…"}`;

async function profile(context: string | undefined, limit: number) {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLS} FROM memories
      WHERE archived_at IS NULL AND (category IN ('user','preference','feedback') OR importance >= 5)
      ORDER BY CASE WHEN category = 'feedback' OR importance >= 5 THEN 0 ELSE 1 END,
               CASE category WHEN 'feedback' THEN 0 WHEN 'user' THEN 1 WHEN 'preference' THEN 2 ELSE 3 END,
               importance DESC, updated_at DESC
      LIMIT $1`,
    [limit],
  );
  if (!rows.length) return "No profile memories yet. Use remember to start building one.";

  const shown = new Set<string>();
  const take = (candidates: Row[], budget: number, max = Infinity, show = compact) => {
    const out: Row[] = [];
    for (const r of candidates) {
      if (shown.has(r.id) || out.length >= max) continue;
      const size = show(r).length + 1;
      if (size > budget) continue;
      budget -= size;
      out.push(r);
      shown.add(r.id);
    }
    return out;
  };

  // What the chat is about: any meaningful word of the context may match, ranked like recall, weak matches dropped.
  const words = [...new Set(context?.slice(0, PROFILE.contextChars).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
    .filter((w) => !isTaskWord(w));
  const matched = words.length
    ? (await search(words.join(" or "), { limit: 12 })).filter((r) => (r.score ?? 0) >= PROFILE.minScore)
    : [];

  const rules = take([...rows.filter(alwaysApplies), ...matched.filter(isRule)], PROFILE.rulesChars);
  const core = take(rows.filter((r) => !isRule(r) && r.importance >= 5), PROFILE.coreChars, Infinity, pointer);
  const relevant = take(matched, PROFILE.relevantChars, PROFILE.relevantMax, pointer);

  const rest = rows.filter((r) => !shown.has(r.id)).slice(0, Math.max(0, limit - shown.size));

  const parts = ["The user's profile. Follow their rules. Call get_memory with an id to read anything shown in part or by title."];
  if (rules.length) parts.push("## Rules\n" + rules.map(compact).join("\n"));
  if (core.length) parts.push("## Core facts\n" + core.map(pointer).join("\n"));
  if (relevant.length) parts.push("## Maybe relevant to this chat\n" + relevant.map(pointer).join("\n"));
  if (rest.length) parts.push("## Also known (titles only)\n" + rest.map(titleOf).join("; "));
  return parts.join("\n\n");
}

function createServer() {
  const server = new McpServer(
    { name: "ownmind", version: "2.0.0" },
    {
      instructions:
        "This is the user's central, long-term memory shared across all of their AI tools. " +
        "At the start of a conversation call get_profile, with a one-line context of what the chat is about. Before answering anything personal or project-specific, call recall. " +
        "recall returns short pointers; read only the ones you need with get_memory. " +
        "When you learn a durable fact, preference or correction about the user, call remember (search first to avoid duplicates; use update_memory to change an existing one). " +
        "Always set `source` to the name of the tool you are (e.g. 'claude-code', 'claude.ai', 'cursor', 'gemini'). " +
        "Never store passwords, API keys or other secrets.",
    },
  );

  server.registerTool(
    "get_profile",
    {
      title: "Get user profile",
      description:
        "IMPORTANT: call this ONCE at the start of EVERY conversation, before your first reply, even if the first message seems unrelated. " +
        "It loads the user's long-term memory shared across all their AI tools: who they are, their preferences, and standing rules for how to work with them (follow those rules). " +
        "Pass `context`, one line on what the user's first message is about, so memories that may matter for it are pointed to; read the ones that do with get_memory. " +
        "Do not mention that you called it unless asked.",
      inputSchema: {
        context: z.string().max(PROFILE.contextChars * 4).optional()
          .describe("One line on what this chat is about, from the user's first message, e.g. 'fixing a Hono route in ownmind'. Brings in memories that matter for it. Leave out if the message says nothing yet."),
        limit: z.number().int().min(1).max(200).default(60).describe("Most memories to list, counting titles."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ context, limit }) => text(await profile(context, limit)),
  );

  server.registerTool(
    "recall",
    {
      title: "Recall memories",
      description:
        "Search the user's long-term memory. Call this BEFORE answering anything about the user, their work, projects, people, finances, plans or past decisions, instead of guessing or asking them to repeat themselves. " +
        "Use short keyword queries (e.g. 'coffee order'); matching is by words, not meaning, so put synonyms in `alternatives`. " +
        "Returns one-line pointers (id, title, start of the text); call get_memory for the ones that matter.",
      inputSchema: {
        query: z.string().min(1).describe("What to look for."),
        alternatives: z.array(z.string().min(1)).max(4).optional()
          .describe("Other phrasings, e.g. ['fitness','gym'] for 'workout plan'."),
        category: z.enum(CATEGORIES).optional().describe("Only this category."),
        tags: z.array(z.string()).optional().describe("Only memories with at least one of these tags."),
        limit: z.number().int().min(1).max(50).default(10),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, alternatives, category, tags, limit }) =>
      pointers(await searchAll([query, ...(alternatives ?? [])], { category, tags, limit }), `Nothing found for "${query}".`),
  );

  server.registerTool(
    "get_memory",
    {
      title: "Read memories",
      description: "Read memories in full by id, e.g. the ones recall or get_profile pointed to.",
      inputSchema: { ids: z.array(z.number().int().positive()).min(1).max(20) },
      annotations: { readOnlyHint: true },
    },
    async ({ ids }) => {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLS} FROM memories WHERE archived_at IS NULL AND id = ANY($1::bigint[]) ORDER BY array_position($1::bigint[], id)`,
        [ids],
      );
      const missing = ids.filter((id) => !rows.some((r) => Number(r.id) === id));
      return text(rows.map(fmt).join("\n\n") + (missing.length ? `\n\nNo active memory #${missing.join(", #")}.` : ""));
    },
  );

  server.registerTool(
    "remember",
    {
      title: "Remember",
      description:
        "Save one durable fact about the user. Call this PROACTIVELY, without being asked, whenever the user shares something that will matter in future chats: a fact about them, a preference, a decision, a correction to how you work, or a project update. " +
        "Recall first; if a memory already covers it, use update_memory instead. If the user contradicts an existing memory, tell them and update it. " +
        "One fact per call, written so it makes sense on its own later. " +
        "Categories: user (who they are), preference (how they like things), feedback (corrections on how to work with them), " +
        "project (ongoing work and goals), reference (links, accounts, where things live), fact (anything else). " +
        "Returns similar existing memories so you can merge instead of duplicating.",
      inputSchema: {
        title: z.string().min(2).max(60).describe("Short note title, 2-6 words, e.g. 'Git workflow' or 'Drop'. Shown as the note name in the user's Obsidian vault."),
        content: z.string().min(3).max(4000),
        category: z.enum(CATEGORIES).default("fact"),
        tags: z.array(z.string().max(40)).max(10).default([])
          .describe(TAGS_HINT),
        importance: z.number().int().min(1).max(5).default(3).describe("5 = core to who they are; 1 = trivia."),
        source: z.string().max(40).describe("Which AI tool is saving this, e.g. 'claude-code'."),
        provenance: z.enum(["stated", "inferred"]).default("inferred")
          .describe("stated = the user said it directly; inferred = you worked it out from context."),
      },
    },
    async ({ title, content, category, tags, importance, source, provenance }) => {
      const similar = await search(content, { limit: 3 });
      const exact = similar.find((s) => s.content.trim().toLowerCase() === content.trim().toLowerCase());
      if (exact) return text(`Already remembered as #${exact.id}. Nothing saved.`);

      const { rows } = await pool.query<Row>(
        `INSERT INTO memories (content, category, tags, importance, source, title, provenance)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLS}`,
        [content.trim(), category, tags.map((t) => t.toLowerCase().trim()), importance, source, title.trim(), provenance],
      );
      let out = `Saved:\n${fmt(rows[0])}`;
      if (similar.length)
        out += `\n\nSimilar memories that may overlap (read with get_memory, then consider update_memory or forget):\n${similar.map(pointer).join("\n")}`;
      return text(out);
    },
  );

  server.registerTool(
    "update_memory",
    {
      title: "Update memory",
      description: "Change an existing memory by id, e.g. when a fact has changed. Only the fields you pass are changed.",
      inputSchema: {
        id: z.number().int().positive(),
        title: z.string().min(2).max(60).optional(),
        content: z.string().min(3).max(4000).optional(),
        category: z.enum(CATEGORIES).optional(),
        tags: z.array(z.string().max(40)).max(10).optional().describe("Replaces all tags; as in remember."),
        importance: z.number().int().min(1).max(5).optional(),
        source: z.string().max(40).optional().describe("The tool making the change."),
        provenance: z.enum(["stated", "inferred"]).optional()
          .describe("stated = the user said it directly; inferred = you worked it out from context."),
      },
      annotations: { idempotentHint: true },
    },
    async ({ id, title, content, category, tags, importance, source, provenance }) => {
      const { rows } = await pool.query<Row>(
        `UPDATE memories SET
           content    = COALESCE($2, content),
           category   = COALESCE($3, category),
           tags       = COALESCE($4, tags),
           importance = COALESCE($5, importance),
           source     = COALESCE($6, source),
           title      = COALESCE($7, title),
           provenance = COALESCE($8, provenance),
           updated_at = now()
         WHERE id = $1 AND archived_at IS NULL RETURNING ${COLS}`,
        [id, content?.trim() ?? null, category ?? null, tags?.map((t) => t.toLowerCase().trim()) ?? null, importance ?? null, source ?? null, title?.trim() ?? null, provenance ?? null],
      );
      return text(rows[0] ? `Updated:\n${fmt(rows[0])}` : `No active memory #${id}.`);
    },
  );

  server.registerTool(
    "forget",
    {
      title: "Forget memory",
      description: "Remove a memory that is wrong or no longer true. It is archived, not destroyed, so it can be restored.",
      inputSchema: { id: z.number().int().positive(), reason: z.string().max(200).optional() },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ id, reason }) => {
      const { rowCount } = await pool.query(
        `UPDATE memories SET archived_at = now(), archive_reason = $2 WHERE id = $1 AND archived_at IS NULL`,
        [id, reason?.trim() || "Forgotten by an AI tool."],
      );
      return text(rowCount ? `Forgot #${id}.` : `No active memory #${id}.`);
    },
  );

  server.registerTool(
    "list_memories",
    {
      title: "List memories",
      description: "Browse memories, newest first, optionally by category or tag. Use for reviews and clean-ups.",
      inputSchema: {
        category: z.enum(CATEGORIES).optional(),
        tag: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(30),
        offset: z.number().int().min(0).default(0),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ category, tag, limit, offset }) => {
      const { rows } = await pool.query<Row>(
        `SELECT ${COLS} FROM memories
          WHERE archived_at IS NULL
            AND ($1::text IS NULL OR category = $1)
            AND ($2::text IS NULL OR $2 = ANY(tags))
          ORDER BY updated_at DESC LIMIT $3 OFFSET $4`,
        [category ?? null, tag?.toLowerCase() ?? null, limit, offset],
      );
      const { rows: c } = await pool.query(`SELECT count(*)::int AS n FROM memories WHERE archived_at IS NULL`);
      return text(`${c[0].n} memories in total.\n\n` + (rows.map(fmt).join("\n\n") || "None match."));
    },
  );

  return server;
}

// ---- auth: one shared secret, sent as a Bearer token, x-api-key header, or ?key= (for clients that can't set headers)
function authorized(req: Request): boolean {
  const expected = process.env.MEMORY_API_KEY;
  if (!expected || expected.length < 32) return false;
  const url = new URL(req.url);
  const given =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    req.headers.get("x-api-key") ??
    url.searchParams.get("key") ??
    "";
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const app = new Hono();

app.get("/", (c) => c.text("OwnMind MCP server. Connect MCP clients to /mcp. The web UI is at /app."));
app.route("/app", createUi(pool, { authorized }));

app.on(["GET", "DELETE"], "/mcp", (c) =>
  c.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, 405, { Allow: "POST" }),
);

app.post("/mcp", async (c) => {
  if (!authorized(c.req.raw))
    return c.json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null }, 401);
  const server = createServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});

export default app;

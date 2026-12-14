// HTML for the web UI ("Paper" look: light, calm, Poppins). Every value goes through hono's html``, which escapes it.
import { html, raw } from "hono/html";
import { icon, type IconName } from "./icons.ts";

export const CATEGORIES = ["user", "preference", "feedback", "project", "reference", "fact"] as const;

export type Memory = {
  id: string; title: string | null; content: string; category: string; tags: string[]; source: string;
  importance: number; provenance: "stated" | "inferred"; created_at: Date; updated_at: Date;
  archived_at?: Date | null; archive_reason?: string | null;
};
export type Conflict = { id: string; reason: string | null; created_at: Date; existing: Memory; newer: Memory };
export type Settled = { id: string; title: string; resolution: string; resolved_by: string; resolved_at: Date };
export type SettledDetail = {
  id: string; reason: string | null; created_at: Date; resolved_at: Date; resolved_by: string; resolution: string;
  existing: Memory; newer: Memory; existingBefore: string | null; newerBefore: string;
};
export type Counts ={ total: number; open: number; archived: number; byCategory: Record<string, number> };

const CATEGORY_ICONS: Record<string, IconName> = {
  user: "user", preference: "slidersHorizontal", feedback: "messageSquareQuote",
  project: "folderKanban", reference: "link", fact: "lightbulb",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ico = (name: IconName, size?: number) => raw(icon(name, size));
export const day = (d: Date) =>
  `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${d.getUTCFullYear() === new Date().getUTCFullYear() ? "" : ` ${d.getUTCFullYear()}`}`;
const stamp = (d: Date) => `${day(d)} ${d.getUTCFullYear()}, ${d.toISOString().slice(11, 16)} UTC`;
const dots = (n: number) => html`<span class="dots" aria-label="Importance ${n} of 5">${"●".repeat(n)}${"○".repeat(5 - n)}</span>`;
const chip = (p: string, extra = "") => html`<span class="chip ${p}">${cap(p)}${extra}</span>`;
const titleOf = (m: Memory) => m.title || m.content.slice(0, 48);

const STYLE = `
:root{--ink:#37352F;--muted:#6F6E69;--line:#EDEDEB;--line2:#E3E2DF;--side:#F7F7F5;--hover:#EBEAE6;--soft:#F1F1EF;
--stated:#1F5BB8;--stated-bg:#E3EEFB;--inferred:#9A4A12;--inferred-bg:#FBEADC;--alert:#D9480F;--ok:#2B7A4B}
*{box-sizing:border-box}
body{margin:0;font-family:Poppins,system-ui,sans-serif;color:var(--ink);background:#fff;font-size:14px;line-height:1.5}
a{color:inherit;text-decoration:none}
button,input,select,textarea{font:inherit;color:inherit}
.i{flex:none;vertical-align:middle}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
:focus-visible{outline:2px solid var(--stated);outline-offset:2px}
.shell{display:flex;flex-wrap:wrap;min-height:100vh}
.side{flex:1 1 248px;background:var(--side);border-right:1px solid var(--line);padding:20px 14px;display:flex;flex-direction:column;gap:22px;position:sticky;top:0;height:100vh;overflow-y:auto;align-self:flex-start}
.brand{display:flex;align-items:center;gap:10px;padding:0 8px}
.mark{width:28px;height:28px;border-radius:7px;background:var(--ink);color:#fff;display:flex;align-items:center;justify-content:center}
.brand small{display:block;font-size:12px;color:var(--muted)}
.nav{display:flex;flex-direction:column;gap:2px}
.nav a{display:flex;align-items:center;gap:10px;padding:7px 10px;border-radius:6px}
.nav a:hover{background:var(--hover)}
.nav a[aria-current]{background:var(--hover);font-weight:500}
.nav .n{margin-left:auto;color:var(--muted);font-weight:400}
.nav .badge{margin-left:auto;background:var(--alert);color:#fff;border-radius:10px;padding:0 8px;font-size:12px;line-height:20px}
.nav-h{font-size:12px;color:var(--muted);padding:0 10px 6px}
.foot{margin-top:auto;padding:0 10px;font-size:12px;color:var(--muted)}
.linkbtn{background:none;border:0;padding:0;color:var(--muted);text-decoration:underline;cursor:pointer;font-size:12px}
main{flex:999 1 560px;min-width:0;padding:48px 32px 64px}
.wrap{max-width:1000px;margin:0 auto;display:flex;flex-direction:column;gap:20px}
.narrow{max-width:860px}.editor{max-width:760px}
h1{margin:0;font-size:32px;font-weight:600;letter-spacing:-.01em;line-height:1.25}
h2{margin:0;font-size:20px;font-weight:600}
.sub{margin:4px 0 0;color:var(--muted);font-size:15px}
.head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:10px 16px;border-radius:8px;border:1px solid var(--line2);background:#fff;cursor:pointer;font-weight:500}
.btn:hover{background:var(--side)}
.btn.dark{background:var(--ink);border-color:var(--ink);color:#fff}
.btn.dark:hover{background:#000}
.btn.sm{min-height:36px;padding:6px 12px;font-size:13px}
.btn:disabled,.btn:disabled:hover{opacity:.4;cursor:not-allowed;background:#fff}
.btn.dark:disabled,.btn.dark:disabled:hover{background:var(--ink)}
.btn.text{border:0;background:none;text-decoration:underline;font-weight:400;padding:10px 8px}
.search{display:flex;align-items:center;gap:10px;border:1px solid var(--line2);border-radius:10px;padding:0 14px;color:var(--muted)}
.search input{border:0;outline:0;background:none;width:100%;padding:12px 0;font-size:15px;color:var(--ink)}
.search:focus-within{border-color:#B9B8B4}
kbd{font:inherit;font-size:12px;border:1px solid var(--line2);border-radius:4px;padding:0 6px}
.filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.filters select{appearance:none;background:var(--side) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%236F6E69' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 10px center;border:1px solid #E9E9E7;border-radius:999px;padding:5px 30px 5px 12px;font-size:13px;cursor:pointer}
.filters .end{margin-left:auto}
.filters .end select{background-color:#fff;border-color:transparent;color:var(--muted)}
.tbl{overflow-x:auto}
table{width:100%;min-width:760px;border-collapse:separate;border-spacing:0;table-layout:fixed}
th,td{text-align:left;padding:12px;border-bottom:1px solid var(--line);vertical-align:middle}
thead th{font-size:12px;font-weight:500;color:var(--muted);border-bottom-color:#E9E9E7;padding:10px 12px}
tbody tr:last-child>*{border-bottom:0}
tbody tr:hover{background:#FBFBFA}
tbody th{font-weight:500}
.clip{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.muted{color:var(--muted)}
.chip{display:inline-block;border-radius:5px;padding:1px 8px;font-size:12px;font-weight:500;white-space:nowrap}
.chip.stated{background:var(--stated-bg);color:var(--stated)}
.chip.inferred{background:var(--inferred-bg);color:var(--inferred)}
.chip.active{background:#EAF5EE;color:var(--ok)}
.chip.archived{background:var(--soft);color:var(--muted)}
.chip.changed{background:#FFF4D6;color:#8A5A00}
a.link{text-decoration:underline}
tbody th a:hover{text-decoration:underline}
.body-view{margin:0;font-size:16px;line-height:1.65;white-space:pre-line;overflow-wrap:anywhere}
.title-view{margin:0;font-size:36px;font-weight:600;letter-spacing:-.015em;line-height:1.25}
.banner{display:flex;align-items:center;gap:12px;flex-wrap:wrap;background:var(--side);border-radius:10px;padding:12px 16px}
.banner .r{margin-left:auto}
.stage{display:flex;flex-direction:column;gap:12px}
.stage h2{font-size:13px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);display:flex;align-items:center;gap:8px}
.side-by .foot2{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.side-by .foot2 a{font-size:12px;text-decoration:underline;color:var(--muted)}
.side-by .foot2 a:hover{color:var(--ink)}
.side-by.gone{opacity:.7}
.side-by.gone p{text-decoration:line-through;text-decoration-color:#B9B8B4}
.dots{font-size:12px;letter-spacing:1px;white-space:nowrap}
.tag{background:var(--soft);border-radius:5px;padding:2px 8px;font-size:13px}
.more{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;color:var(--muted);font-size:13px}
.empty{border:1px dashed var(--line2);border-radius:12px;padding:40px 24px;text-align:center;color:var(--muted)}
.empty strong{display:block;color:var(--ink);font-size:16px;font-weight:500;margin-bottom:4px}
.flash{display:flex;align-items:center;gap:8px;background:#EAF5EE;color:var(--ok);border-radius:8px;padding:10px 14px;font-weight:500}
.error{background:#FDECEA;color:#A4271B;border-radius:8px;padding:10px 14px}
.tabs{display:flex;gap:20px;border-bottom:1px solid var(--line)}
.tabs a{padding:0 0 10px;border-bottom:2px solid transparent;color:var(--muted)}
.tabs a[aria-current]{border-bottom-color:var(--ink);color:var(--ink);font-weight:500}
.card{border:1px solid #E9E9E7;border-radius:12px;padding:24px;display:flex;flex-direction:column;gap:20px}
.card-h{display:flex;align-items:baseline;justify-content:space-between;gap:16px;flex-wrap:wrap}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}
.side-by{border-radius:10px;padding:18px;display:flex;flex-direction:column;gap:12px;background:var(--side)}
.side-by.newer{background:#fff;border:1px dashed #D8D7D3}
.side-by .top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:var(--muted)}
.side-by p{margin:0;font-size:16px;white-space:pre-line}
.side-by small{font-size:12px;color:var(--muted)}
.actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.actions .note{margin-left:auto;font-size:12px;color:var(--muted)}
details.merge>summary{list-style:none;cursor:pointer;text-decoration:underline;padding:10px 8px;min-height:44px;display:inline-flex;align-items:center}
details.merge>summary::-webkit-details-marker{display:none}
details.merge[open]{flex-basis:100%;order:9}
details.merge form{display:flex;flex-direction:column;gap:10px;margin-top:8px}
.rows{display:flex;flex-direction:column;border-top:1px solid var(--line)}
.rows a{display:flex;align-items:center;gap:16px;border-bottom:1px solid var(--line);padding:16px 4px;min-height:44px}
.rows a:hover{background:#FBFBFA}
.rows .t{font-weight:500;flex:0 0 200px}
.rows .d{flex:1;min-width:0}
.rows .m{font-size:12px;color:var(--muted);white-space:nowrap}
.crumbs{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:13px;color:var(--muted)}
.crumbs .r{margin-left:auto}
.title-in{border:0;outline:0;padding:0;font-size:36px;font-weight:600;letter-spacing:-.015em;width:100%;background:none}
.title-in::placeholder{color:#C4C3BF}
.props{margin:0;display:grid;grid-template-columns:140px minmax(0,1fr);gap:10px 16px;align-items:center}
.props dt{color:var(--muted)}.props dd{margin:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.props select,.props .tags-in{border:1px solid var(--line2);border-radius:6px;padding:6px 10px;background:#fff;min-height:36px}
.props .tags-in{width:100%;max-width:420px}
.hint{font-size:12px;color:var(--muted)}
.seg{position:relative;display:inline-flex;background:var(--soft);border-radius:8px;padding:3px}
.seg input,.imp input{position:absolute;left:0;top:0;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
.seg label{padding:6px 14px;border-radius:6px;font-size:13px;font-weight:500;color:var(--muted);cursor:pointer;min-height:34px;display:flex;align-items:center}
.seg input:checked+label{background:#fff;color:var(--stated)}
.seg input[value=inferred]:checked+label{color:var(--inferred)}
.seg input:focus-visible+label,.imp input:focus-visible+label{outline:2px solid var(--stated)}
.imp{position:relative;display:flex;gap:6px}
.imp label{width:34px;height:34px;border:1px solid var(--line2);border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:13px;cursor:pointer}
.imp input:checked+label{background:var(--ink);border-color:var(--ink);color:#fff}
.rule{border:0;border-top:1px solid var(--line);margin:0}
.body-in{display:flex;flex-direction:column;gap:8px}
.body-in span{font-size:12px;color:var(--muted)}
textarea{border:1px solid transparent;border-radius:8px;padding:10px 12px;font-size:16px;line-height:1.65;resize:vertical;outline:0;background:#FBFBFA;width:100%}
textarea:focus{border-color:var(--line2);background:#fff}
.login{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:40px 20px;background:var(--side)}
.login main{flex:none;padding:0;width:100%;max-width:380px;display:flex;flex-direction:column;gap:28px}
.login .top{display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center}
.login .mark{width:44px;height:44px;border-radius:11px}
.login h1{font-size:26px}
.login form{background:#fff;border:1px solid #E9E9E7;border-radius:14px;padding:28px;display:flex;flex-direction:column;gap:18px}
.login .f{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:500}
.pw{position:relative;display:flex}
.login .pw input{flex:1;min-width:0;border:1px solid #D8D7D3;border-radius:8px;padding:11px 48px 11px 12px;font-size:15px;min-height:44px}
.eye{position:absolute;right:2px;top:50%;transform:translateY(-50%);width:44px;height:40px;border:0;border-radius:6px;background:none;color:var(--muted);cursor:pointer;display:flex;align-items:center;justify-content:center}
.eye[hidden]{display:none}
.eye:hover{color:var(--ink);background:var(--side)}
.eye .off,.eye[aria-pressed=true] .on{display:none}
.eye[aria-pressed=true] .off{display:flex}
.eye .on{display:flex}
.login .check{display:flex;align-items:center;gap:8px;font-size:13px}
.login .check input{width:16px;height:16px;margin:0;accent-color:var(--ink)}
.login .btn{justify-content:center}
.login p.note{margin:0;text-align:center;font-size:13px;color:var(--muted)}
@media (max-width:640px){.side{position:static;height:auto;overflow:visible;align-self:stretch;padding:12px 10px;gap:10px;border-right:0;border-bottom:1px solid var(--line)}.cats{display:none}.top{flex-direction:row;flex-wrap:wrap}.top a .n,.top a .badge{margin-left:4px}.foot{margin-top:0}main{padding:28px 18px 48px}h1{font-size:26px}.props{grid-template-columns:1fr}.rows .t{flex-basis:auto}.rows .m{display:none}}
`;

const SCRIPT = `
document.querySelectorAll("select[data-auto]").forEach((s) => s.addEventListener("change", () => s.form.submit()));
document.addEventListener("keydown", (e) => {
  const q = document.getElementById("q");
  if (e.key === "/" && q && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); q.focus(); }
});
document.querySelectorAll("[data-eye]").forEach((b) => {
  const input = document.getElementById(b.dataset.eye);
  b.hidden = false;
  b.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    b.setAttribute("aria-pressed", String(show));
    b.setAttribute("aria-label", show ? "Hide password" : "Show password");
    input.focus();
  });
});
// Save stays off until the form differs from what was loaded (and goes off again if you undo the edit).
document.querySelectorAll("form[data-dirty]").forEach((f) => {
  const btn = f.querySelector("[data-save]");
  const snap = () => new URLSearchParams(new FormData(f)).toString();
  const start = snap();
  const check = () => { btn.disabled = snap() === start; };
  check();
  f.addEventListener("input", check);
  f.addEventListener("change", check);
});
document.querySelectorAll("form[data-confirm]").forEach((f) => f.addEventListener("submit", (e) => { if (!confirm(f.dataset.confirm)) e.preventDefault(); }));
`;

function page(title: string, nonce: string, body: unknown) {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · OwnMind</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600&display=swap">
<style nonce="${nonce}">${raw(STYLE)}</style>
</head>
<body>
${body}
<script nonce="${nonce}">${raw(SCRIPT)}</script>
</body>
</html>`;
}

type Active = "memories" | "review" | "archive";

function shell(opts: { title: string; nonce: string; active: Active; counts: Counts; category?: string }, content: unknown) {
  const { counts, active } = opts;
  const cur = (on: boolean) => (on ? raw(' aria-current="page"') : "");
  return page(opts.title, opts.nonce, html`<div class="shell">
<nav class="side" aria-label="Main">
  <div class="brand">
    <div class="mark">${ico("brain", 17)}</div>
    <div><span style="font-weight:600">OwnMind</span><small>${counts.total} memories</small></div>
  </div>
  <div class="nav top">
    <a href="/app/memories"${cur(active === "memories" && !opts.category)}>${ico("library")}All memories<span class="n">${counts.total}</span></a>
    <a href="/app/review"${cur(active === "review")}>${ico("inbox")}Review${counts.open ? html`<span class="badge">${counts.open}</span>` : html`<span class="n">0</span>`}</a>
    <a href="/app/archive"${cur(active === "archive")}>${ico("archive")}Archive<span class="n">${counts.archived}</span></a>
  </div>
  <div class="nav cats">
    <div class="nav-h">Categories</div>
    ${CATEGORIES.map((c) => html`<a href="/app/memories?category=${c}"${cur(opts.category === c)}>${ico(CATEGORY_ICONS[c])}${cap(c)}<span class="n">${counts.byCategory[c] ?? 0}</span></a>`)}
  </div>
  <form class="foot" method="post" action="/app/logout">Signed in · <button class="linkbtn" type="submit">Log out</button></form>
</nav>
<main>${content}</main>
</div>`);
}

// ---- Sign in
export function loginView(nonce: string, opts: { error?: string; off?: boolean; next?: string }) {
  return page("Sign in", nonce, html`<div class="login"><main>
  <div class="top">
    <div class="mark">${ico("brain", 24)}</div>
    <div><h1>Sign in to OwnMind</h1><p class="sub">Your long-term memory, in one place.</p></div>
  </div>
  ${opts.off
    ? html`<div class="error">The web UI is off until it has a password. Run <code>ownmind ui password</code> in a terminal, or add <code>UI_PASSWORD</code> (12 or more characters) to <code>.env.local</code> and run <code>npm run deploy</code>.</div>`
    : html`<form method="post" action="/app/login">
    ${opts.error ? html`<div class="error" role="alert">${opts.error}</div>` : ""}
    <input type="hidden" name="next" value="${opts.next ?? ""}">
    <div class="f"><label for="pw">Password</label>
      <div class="pw"><input id="pw" type="password" name="password" autocomplete="current-password" required autofocus>
        <button class="eye" type="button" data-eye="pw" aria-label="Show password" aria-pressed="false" hidden><span class="on">${ico("eye", 18)}</span><span class="off">${ico("eyeOff", 18)}</span></button></div></div>
    <label class="check"><input type="checkbox" name="remember" value="1">Keep me signed in on this device</label>
    <button class="btn dark" type="submit">${ico("lock")}Sign in</button>
  </form>`}
  <p class="note">This password is only for the web UI. It is separate from the API key your AI tools use.</p>
</main></div>`);
}

// ---- All memories
export type ListFilters = { q: string; category: string; provenance: string; source: string; importance: string; sort: string; limit: number };

export function memoriesView(nonce: string, counts: Counts, opts: { rows: Memory[]; f: ListFilters; sources: string[]; matched: number; saved?: string }) {
  const { f } = opts;
  const opt = (v: string, label: string, sel: string) => html`<option value="${v}"${sel === v ? raw(" selected") : ""}>${label}</option>`;
  const nextQs = new URLSearchParams(Object.entries({ ...f, limit: String(f.limit + 50) }).filter(([, v]) => v !== "") as [string, string][]);
  const heading = f.category ? cap(f.category) : "All memories";
  return shell({ title: heading, nonce, active: "memories", counts, category: f.category }, html`<div class="wrap">
  <header class="head">
    <div><h1>${heading}</h1><p class="sub">Everything your connected AI tools can recall.</p></div>
    <a class="btn dark" href="/app/memories/new">${ico("plus")}New memory</a>
  </header>
  ${opts.saved ? html`<div class="flash" role="status">${ico("check")}${opts.saved}</div>` : ""}
  <form method="get" action="/app/memories" style="display:flex;flex-direction:column;gap:14px">
    <label class="search">${ico("search", 18)}<span class="sr">Search memories</span>
      <input id="q" name="q" value="${f.q}" placeholder="Search titles, text and tags" autocomplete="off"><kbd>/</kbd></label>
    <div class="filters">
      <label><span class="sr">Category</span><select name="category" data-auto>${opt("", "Category: any", f.category)}${CATEGORIES.map((c) => opt(c, cap(c), f.category))}</select></label>
      <label><span class="sr">Stated or inferred</span><select name="provenance" data-auto>${opt("", "Stated or inferred: any", f.provenance)}${opt("stated", "Stated", f.provenance)}${opt("inferred", "Inferred", f.provenance)}</select></label>
      <label><span class="sr">Source</span><select name="source" data-auto>${opt("", "Source: any", f.source)}${opts.sources.map((s) => opt(s, s, f.source))}</select></label>
      <label><span class="sr">Importance</span><select name="importance" data-auto>${opt("", "Importance: any", f.importance)}${["5", "4", "3", "2"].map((n) => opt(n, `Importance ${n}${n === "5" ? "" : "+"}`, f.importance))}</select></label>
      <label class="end"><span class="sr">Sort</span><select name="sort" data-auto>${opt("", "Sort: newest", f.sort)}${opt("importance", "Sort: importance", f.sort)}${opt("title", "Sort: title", f.sort)}</select></label>
      <noscript><button class="btn sm" type="submit">Apply</button></noscript>
    </div>
  </form>
  ${opts.rows.length
    ? html`<div class="tbl"><table>
    <thead><tr>
      <th scope="col" style="width:22%">Title</th><th scope="col" style="width:38%">Memory</th><th scope="col" style="width:11%">Category</th>
      <th scope="col" style="width:11%">Provenance</th><th scope="col" style="width:10%">Importance</th><th scope="col" style="width:8%">Updated</th>
    </tr></thead>
    <tbody>${opts.rows.map((m) => html`<tr>
      <th scope="row"><a class="clip" style="display:block" href="/app/memories/${m.id}">${titleOf(m)}</a></th>
      <td class="muted"><div class="clip">${m.content}</div></td>
      <td>${cap(m.category)}</td>
      <td>${chip(m.provenance)}</td>
      <td>${dots(m.importance)}</td>
      <td class="muted">${day(m.updated_at)}</td>
    </tr>`)}</tbody>
  </table></div>
  <div class="more"><span>Showing ${opts.rows.length} of ${opts.matched}</span>
    ${opts.rows.length < opts.matched ? html`<a class="btn sm" href="/app/memories?${nextQs.toString()}">Show more</a>` : ""}</div>`
    : html`<div class="empty"><strong>Nothing here</strong>${f.q ? html`No memory matches “${f.q}”. Try fewer words or clear the filters.` : "No memories match these filters."}</div>`}
</div>`);
}

// ---- Edit or create one memory
export function editorView(nonce: string, counts: Counts, opts: { m: Partial<Memory> & { content: string }; error?: string; saved?: boolean; restored?: boolean }) {
  const { m } = opts;
  const isNew = !m.id;
  const prov = m.provenance ?? "stated";
  const imp = m.importance ?? 3;
  return shell({ title: isNew ? "New memory" : titleOf(m as Memory), nonce, active: "memories", counts }, html`<div class="wrap editor">
  <div class="crumbs">
    <a href="/app/memories">${ico("arrowLeft", 14)} All memories</a><span aria-hidden="true">/</span><span>${isNew ? "New" : cap(m.category ?? "")}</span>
    ${isNew ? "" : html`<span class="r">#${m.id} · updated ${m.updated_at ? day(m.updated_at) : ""}</span>`}
  </div>
  ${opts.saved ? html`<div class="flash" role="status">${ico("check")}Saved. Every AI gets this version the next time it recalls.</div>` : ""}
  ${opts.restored ? html`<div class="flash" role="status">${ico("archiveRestore")}Restored. Your AI tools can recall it again.</div>` : ""}
  ${opts.error ? html`<div class="error" role="alert">${opts.error}</div>` : ""}
  <form method="post" action="${isNew ? "/app/memories" : `/app/memories/${m.id}`}" style="display:flex;flex-direction:column;gap:22px"${
    isNew || opts.error ? "" : raw(" data-dirty")}>
    <label><span class="sr">Title</span><input class="title-in" name="title" value="${m.title ?? ""}" placeholder="Untitled" maxlength="60" required></label>
    <dl class="props">
      <dt>Category</dt>
      <dd><select name="category" aria-label="Category">${CATEGORIES.map((c) => html`<option value="${c}"${(m.category ?? "fact") === c ? raw(" selected") : ""}>${cap(c)}</option>`)}</select></dd>
      <dt>Provenance</dt>
      <dd><div class="seg" role="radiogroup" aria-label="Provenance">
          <input type="radio" id="p-s" name="provenance" value="stated"${prov === "stated" ? raw(" checked") : ""}><label for="p-s">Stated</label>
          <input type="radio" id="p-i" name="provenance" value="inferred"${prov === "inferred" ? raw(" checked") : ""}><label for="p-i">Inferred</label>
        </div><span class="hint">Stated: you said it. Inferred: an AI worked it out. Stated wins a conflict.</span></dd>
      <dt>Importance</dt>
      <dd><div class="imp" role="radiogroup" aria-label="Importance">${[1, 2, 3, 4, 5].map((n) => html`<input type="radio" id="i${n}" name="importance" value="${n}"${imp === n ? raw(" checked") : ""}><label for="i${n}">${n}</label>`)}</div>
        <span class="hint">5 is core to who you are; 1 is trivia.</span></dd>
      <dt><label for="tags">Tags</label></dt>
      <dd><input class="tags-in" id="tags" name="tags" value="${(m.tags ?? []).join(", ")}" placeholder="work, design"></dd>
      ${isNew ? "" : html`<dt>Saved by</dt><dd>${m.source}</dd><dt>Created</dt><dd>${m.created_at ? stamp(m.created_at) : ""}</dd>`}
    </dl>
    <hr class="rule">
    <label class="body-in"><span>Memory</span><textarea name="content" rows="8" required maxlength="4000">${m.content}</textarea></label>
    <div class="actions">
      <button class="btn dark" type="submit" data-save>${ico("check")}${isNew ? "Save memory" : "Save changes"}</button>
      <a class="btn" href="/app/memories">Cancel</a>
      ${isNew ? "" : html`<button class="btn text" style="margin-left:auto" type="submit" form="archive-form">${ico("archive")}Archive this memory</button>`}
    </div>
  </form>
  ${isNew ? "" : html`<form id="archive-form" method="post" action="/app/memories/${m.id}/archive" data-confirm="Archive this memory? No AI will load it, and you can restore it from Archive."></form>`}
</div>`);
}

// ---- Archive
export function archiveView(nonce: string, counts: Counts, opts: { rows: Memory[]; q: string; restored?: boolean }) {
  return shell({ title: "Archive", nonce, active: "archive", counts }, html`<div class="wrap">
  <header><h1>Archive</h1><p class="sub">${counts.archived} archived memories. No AI loads these. Restore puts one back.</p></header>
  ${opts.restored ? html`<div class="flash" role="status">${ico("archiveRestore")}Restored. Your AI tools can recall it again.</div>` : ""}
  <form method="get" action="/app/archive"><label class="search">${ico("search", 18)}<span class="sr">Search the archive</span>
    <input id="q" name="q" value="${opts.q}" placeholder="Search the archive" autocomplete="off"><kbd>/</kbd></label></form>
  ${opts.rows.length
    ? html`<div class="tbl"><table>
    <thead><tr><th scope="col" style="width:18%">Title</th><th scope="col" style="width:34%">Memory</th><th scope="col" style="width:28%">Why it was archived</th>
      <th scope="col" style="width:9%">Archived</th><th scope="col" style="width:11%"><span class="sr">Restore</span></th></tr></thead>
    <tbody>${opts.rows.map((m) => html`<tr>
      <th scope="row"><a class="clip" style="display:block" href="/app/archive/${m.id}">${titleOf(m)}</a></th>
      <td class="muted"><div class="clip">${m.content}</div></td>
      <td>${m.archive_reason ? reasonLinks(m.archive_reason) : html`<span class="muted">No reason recorded</span>`}</td>
      <td class="muted">${m.archived_at ? day(m.archived_at) : ""}</td>
      <td style="text-align:right"><form method="post" action="/app/archive/${m.id}/restore"><button class="btn sm" type="submit">${ico("archiveRestore", 14)}Restore</button></form></td>
    </tr>`)}</tbody>
  </table></div>`
    : html`<div class="empty"><strong>${opts.q ? "Nothing found" : "The archive is empty"}</strong>${opts.q ? "No archived memory matches." : "Memories you or your AI tools archive show up here."}</div>`}
</div>`);
}

// Archive reasons name other memories as "#12": make those links (each memory's page redirects if it's archived).
function reasonLinks(reason: string) {
  return reason.split(/(#\d+)/).map((part) =>
    /^#\d+$/.test(part) ? html`<a class="link" href="/app/memories/${part.slice(1)}">${part}</a>` : part);
}

// ---- One archived memory, read only
export function archivedView(nonce: string, counts: Counts, opts: { m: Memory }) {
  const { m } = opts;
  return shell({ title: titleOf(m), nonce, active: "archive", counts }, html`<div class="wrap editor">
  <div class="crumbs">
    <a href="/app/archive">${ico("arrowLeft", 14)} Archive</a><span aria-hidden="true">/</span><span>${cap(m.category)}</span>
    <span class="r">#${m.id} · archived ${m.archived_at ? day(m.archived_at) : ""}</span>
  </div>
  <div class="banner">${ico("archive")}<span>Archived. No AI loads this memory. Restore it to recall and edit it again.</span>
    <form class="r" method="post" action="/app/archive/${m.id}/restore"><input type="hidden" name="back" value="memory">
      <button class="btn dark sm" type="submit">${ico("archiveRestore", 14)}Restore</button></form></div>
  <h1 class="title-view">${titleOf(m)}</h1>
  <dl class="props">
    <dt>Why archived</dt><dd>${m.archive_reason ? reasonLinks(m.archive_reason) : html`<span class="muted">No reason recorded</span>`}</dd>
    <dt>Archived</dt><dd>${m.archived_at ? stamp(m.archived_at) : ""}</dd>
    <dt>Category</dt><dd>${cap(m.category)}</dd>
    <dt>Provenance</dt><dd>${chip(m.provenance)}</dd>
    <dt>Importance</dt><dd>${dots(m.importance)}</dd>
    <dt>Tags</dt><dd>${m.tags.length ? m.tags.map((t) => html`<span class="tag">${t}</span>`) : html`<span class="muted">None</span>`}</dd>
    <dt>Saved by</dt><dd>${m.source}</dd>
    <dt>Created</dt><dd>${stamp(m.created_at)}</dd>
  </dl>
  <hr class="rule">
  <div class="body-in"><span>Memory</span><p class="body-view">${m.content}</p></div>
</div>`);
}

// ---- Review queue
const RESOLUTIONS: Record<string, string> = {
  keep_existing: "Kept the first one", use_newer: "Used the newer one", keep_both: "Kept both", merged: "Merged",
};

function conflictCard(c: Conflict) {
  const { existing: a, newer: b } = c;
  const keepLabel = a.provenance === "stated" ? "Keep stated" : "Keep the first";
  const who = (m: Memory) => (m.provenance === "stated" ? "You said this." : "An AI guessed this from a chat.");
  return html`<article class="card" aria-labelledby="c-${c.id}">
  <div class="card-h"><h2 id="c-${c.id}">${titleOf(a)}</h2><span class="muted" style="font-size:13px">${cap(a.category)}${c.reason ? ` · ${c.reason}` : ""}</span></div>
  <div class="pair">
    <div class="side-by">
      <div class="top">${chip(a.provenance, " · active")}<span>${day(a.updated_at)} · ${a.source}</span></div>
      <p>${a.content}</p><small>${who(a)} Importance ${a.importance} of 5</small>
    </div>
    <div class="side-by newer">
      <div class="top">${chip(b.provenance, " · newer")}<span>${day(b.updated_at)} · ${b.source}</span></div>
      <p>${b.content}</p><small>${who(b)} Importance ${b.importance} of 5</small>
    </div>
  </div>
  <div class="actions">
    <form method="post" action="/app/review/${c.id}"><input type="hidden" name="action" value="keep_existing"><button class="btn dark" type="submit">${ico("check")}${keepLabel}</button></form>
    <form method="post" action="/app/review/${c.id}"><input type="hidden" name="action" value="use_newer"><button class="btn" type="submit">${ico("undo2")}Use newer</button></form>
    <form method="post" action="/app/review/${c.id}"><input type="hidden" name="action" value="keep_both"><button class="btn text" type="submit">${ico("layers")}Keep both</button></form>
    <details class="merge"><summary>${ico("gitMerge")}&nbsp;Edit and merge</summary>
      <form method="post" action="/app/review/${c.id}"><input type="hidden" name="action" value="merged">
        <label class="body-in"><span>The merged memory (replaces both)</span><textarea name="content" rows="4" required maxlength="4000">${a.content}\n${b.content}</textarea></label>
        <div><button class="btn dark" type="submit">Save merged version</button></div>
      </form>
    </details>
    <span class="note">The one you don't keep is archived, never deleted.</span>
  </div>
</article>`;
}

export function reviewView(nonce: string, counts: Counts, opts: { tab: "open" | "settled"; open: Conflict[]; current: Conflict | null; settled: Settled[]; done?: string }) {
  const cur = (on: boolean) => (on ? raw(' aria-current="page"') : "");
  const rest = opts.open.filter((c) => c.id !== opts.current?.id);
  return shell({ title: "Review", nonce, active: "review", counts }, html`<div class="wrap narrow">
  <header><h1>Review</h1><p class="sub">${counts.open
    ? `${counts.open} ${counts.open === 1 ? "conflict needs" : "conflicts need"} you. Until you choose, the first memory stays active.`
    : "Nothing needs you right now."}</p></header>
  ${opts.done ? html`<div class="flash" role="status">${ico("check")}${opts.done}</div>` : ""}
  <nav class="tabs" aria-label="Review">
    <a href="/app/review"${cur(opts.tab === "open")}>Needs you · ${counts.open}</a>
    <a href="/app/review?tab=settled"${cur(opts.tab === "settled")}>Settled · ${opts.settled.length}</a>
  </nav>
  ${opts.tab === "settled"
    ? opts.settled.length
      ? html`<div class="tbl"><table>
      <thead><tr><th scope="col" style="width:32%">Topic</th><th scope="col" style="width:24%">Outcome</th><th scope="col" style="width:18%">Settled by</th><th scope="col" style="width:12%">When</th><th scope="col" style="width:14%"><span class="sr">Open</span></th></tr></thead>
      <tbody>${opts.settled.map((s) => html`<tr><th scope="row"><a class="clip" style="display:block" href="/app/review/${s.id}">${s.title}</a></th><td>${RESOLUTIONS[s.resolution] ?? s.resolution}</td>
        <td class="muted">${s.resolved_by === "auto" ? "Automatically" : "You"}</td><td class="muted">${day(s.resolved_at)}</td>
        <td style="text-align:right"><a class="btn sm" href="/app/review/${s.id}" aria-label="Open before and after for ${s.title}">Open</a></td></tr>`)}</tbody>
    </table></div>`
      : html`<div class="empty"><strong>Nothing settled yet</strong>Conflicts you settle here, and ones settled by the rules, show up in this list.</div>`
    : opts.current
      ? html`${conflictCard(opts.current)}
    ${rest.length ? html`<div class="rows">${rest.map((c) => html`<a href="/app/review?id=${c.id}">
      <span class="t clip">${titleOf(c.existing)}</span>
      <span class="d clip muted">${c.existing.content} → ${c.newer.content}</span>
      <span class="m">${cap(c.existing.category)} · importance ${Math.max(c.existing.importance, c.newer.importance)} · ${day(c.created_at)}</span></a>`)}</div>` : ""}`
      : html`<div class="empty"><strong>All clear</strong>When an AI saves something that contradicts what you said, and it matters, it lands here for you to settle.</div>`}
</div>`);
}

// ---- One settled conflict: before and after
const OUTCOMES: Record<string, string> = {
  keep_existing: "The first memory stayed. The newer one was archived.",
  use_newer: "The newer memory replaced the first, which was archived.",
  keep_both: "Both memories stayed in use.",
  merged: "The two became one memory. The newer one was archived.",
};

export function settledView(nonce: string, counts: Counts, d: SettledDetail) {
  const { existing: a, newer: b } = d;
  const who = d.resolved_by === "auto" ? "Settled automatically by your conflict rules" : "You settled this";
  const before = (m: Memory, label: string, text: string | null, cls = "") => html`<div class="side-by ${cls}">
      <div class="top">${chip(m.provenance, ` · ${label}`)}<span>#${m.id} · ${m.source}</span></div>
      ${text === null
        ? html`<p class="muted" style="font-size:14px">The text from before the merge wasn't kept. Conflicts settled from now on keep it.</p>`
        : html`<p>${text}</p>`}
      <small>Importance ${m.importance} of 5</small>
    </div>`;
  const after = (m: Memory, was: string | null) => {
    const gone = !!m.archived_at;
    const changed = was !== null && was !== m.content;
    return html`<div class="side-by ${gone ? "gone" : ""}">
      <div class="top"><span>${gone ? html`<span class="chip archived">Archived</span>` : html`<span class="chip active">In use</span>`}
        ${changed ? html` <span class="chip changed">${d.resolution === "merged" && !gone ? "Merged text" : "Edited since"}</span>` : ""}</span>
        <span>#${m.id}</span></div>
      <p>${m.content}</p>
      <div class="foot2"><small>${gone ? (m.archive_reason ? reasonLinks(m.archive_reason) : "Archived") : html`${cap(m.provenance)} · importance ${m.importance} of 5`}</small>
        <a href="${gone ? `/app/archive/${m.id}` : `/app/memories/${m.id}`}">Open memory</a></div>
    </div>`;
  };
  return shell({ title: `Settled: ${titleOf(a)}`, nonce, active: "review", counts }, html`<div class="wrap narrow">
  <div class="crumbs">
    <a href="/app/review?tab=settled">${ico("arrowLeft", 14)} Settled</a><span aria-hidden="true">/</span><span>${cap(a.category)}</span>
    <span class="r">Conflict #${d.id} · raised ${day(d.created_at)}</span>
  </div>
  <header><h1>${titleOf(a)}</h1>
    <p class="sub">${RESOLUTIONS[d.resolution] ?? d.resolution}. ${who} on ${stamp(d.resolved_at)}.</p></header>
  ${d.reason ? html`<div class="banner">${ico("info")}<span>${d.reason}</span></div>` : ""}
  <section class="stage" aria-labelledby="h-before">
    <h2 id="h-before">Before</h2>
    <div class="pair">${before(a, "first", d.existingBefore)}${before(b, "newer", d.newerBefore, "newer")}</div>
  </section>
  <section class="stage" aria-labelledby="h-after">
    <h2 id="h-after">After</h2>
    <p class="muted" style="margin:0">${OUTCOMES[d.resolution] ?? ""} This is how both memories stand today.</p>
    <div class="pair">${after(a, d.existingBefore)}${after(b, d.newerBefore)}</div>
  </section>
</div>`);
}

export function notFoundView(nonce: string, counts: Counts) {
  return shell({ title: "Not found", nonce, active: "memories", counts }, html`<div class="wrap narrow">
  <div class="empty"><strong>Not found</strong>That memory doesn't exist or is archived. <a href="/app/memories" style="text-decoration:underline">Back to all memories</a></div></div>`);
}

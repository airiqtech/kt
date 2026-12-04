#!/usr/bin/env node
// Build KT pages: node kt/build.mjs [topic ...]   (no args = every topic)
// Inlines engine/kt.css, engine/kt.js, topics/<topic>.json and topics/<topic>.widgets.js
// into one self-contained file dist/<topic>.html, and rewrites dist/index.html.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const topicsDir = path.join(root, "topics");
const dist = path.join(root, "dist");
fs.mkdirSync(dist, { recursive: true });

const BLOCKS = {
  h3: ["text"], p: ["text"], callout: ["text"], list: ["items"], olist: ["items"], formula: ["lines"],
  table: ["columns", "rows"], tldr: ["items"], glossary: [], gotchas: ["items"], readOrder: ["items"],
  people: ["rows"], serviceMap: ["nodes", "edges"], flow: ["lanes", "scenarios"],
  stateMachine: ["states", "transitions", "start"], widget: ["name"],
};

function validate(d, topic, widgetsJs) {
  const errs = [];
  const need = (o, keys, where) => keys.forEach((k) => { if (o[k] === undefined) errs.push(`${where}: missing "${k}"`); });
  need(d, ["topic", "title", "generated", "lede", "sources", "glossary", "sections"], topic);
  const ids = new Set();
  (d.sections || []).forEach((s, si) => {
    const w = `section ${s.id || si}`;
    need(s, ["id", "title", "blocks"], w);
    if (ids.has(s.id)) errs.push(`${w}: duplicate id`);
    ids.add(s.id);
    (s.blocks || []).forEach((b, bi) => {
      const bw = `${w} block ${bi} (${b.type})`;
      if (!BLOCKS[b.type]) return errs.push(`${bw}: unknown type`);
      need(b, BLOCKS[b.type], bw);
      if (b.type === "table") (b.rows || []).forEach((r, ri) => { if (r.length !== b.columns.length) errs.push(`${bw}: row ${ri} has ${r.length} cells, expected ${b.columns.length}`); });
      if (b.type === "serviceMap") {
        const nid = new Set((b.nodes || []).map((n) => n.id));
        (b.nodes || []).forEach((n) => need(n, ["id", "label", "x", "y"], `${bw} node ${n.id}`));
        (b.edges || []).forEach((e, ei) => { if (!nid.has(e.from) || !nid.has(e.to)) errs.push(`${bw} edge ${ei}: unknown node ${e.from}→${e.to}`); });
      }
      if (b.type === "flow") {
        const lid = new Set((b.lanes || []).map((l) => l.id));
        (b.scenarios || []).forEach((sc) => (sc.steps || []).forEach((st, i) => {
          if (!lid.has(st.from) || !lid.has(st.to)) errs.push(`${bw} "${sc.name}" step ${i + 1}: unknown lane`);
          if (!st.label) errs.push(`${bw} "${sc.name}" step ${i + 1}: missing label`);
        }));
      }
      if (b.type === "stateMachine") {
        const sid = new Set((b.states || []).map((x) => x.id));
        if (!sid.has(b.start)) errs.push(`${bw}: start "${b.start}" is not a state`);
        (b.transitions || []).forEach((t, ti) => { if (!sid.has(t.from) || !sid.has(t.to)) errs.push(`${bw} transition ${ti}: unknown state`); });
      }
      if (b.type === "widget" && !(widgetsJs || "").includes(`registerWidget("${b.name}"`)) errs.push(`${bw}: widget "${b.name}" not registered in topics/${topic}.widgets.js`);
    });
  });
  // glossary links must resolve
  const gl = new Set(Object.keys(d.glossary || {}).map((k) => k.toLowerCase()));
  const json = JSON.stringify(d.sections);
  for (const m of json.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)) if (!gl.has(m[1].trim().toLowerCase())) errs.push(`glossary link [[${m[1]}]] has no glossary entry`);
  return errs;
}

const css = read("engine/kt.css"), engine = read("engine/kt.js");
const safe = (s) => s.replace(/<\/(script)/gi, "<\\/$1");
const want = process.argv.slice(2);
const all = fs.readdirSync(topicsDir).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
const topics = want.length ? want : all;
let failed = false;

for (const t of topics) {
  const jp = path.join(topicsDir, t + ".json");
  if (!fs.existsSync(jp)) { console.error(`✗ ${t}: topics/${t}.json not found`); failed = true; continue; }
  let data;
  try { data = JSON.parse(fs.readFileSync(jp, "utf8")); } catch (e) { console.error(`✗ ${t}: invalid JSON: ${e.message}`); failed = true; continue; }
  const wp = path.join(topicsDir, t + ".widgets.js");
  const widgets = fs.existsSync(wp) ? fs.readFileSync(wp, "utf8") : "";
  const errs = validate(data, t, widgets);
  if (errs.length) { console.error(`✗ ${t}:\n  - ` + errs.join("\n  - ")); failed = true; continue; }
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>KT: ${data.title.replace(/</g, "&lt;")}</title>
<style>
${css}
</style>
</head>
<body>
<noscript>This page needs JavaScript.</noscript>
<script>
${safe(engine)}
</script>
<script>window.KT_DATA = ${safe(JSON.stringify(data))};</script>
${widgets ? `<script>\n${safe(widgets)}\n</script>` : ""}
<script>KT.render();</script>
</body>
</html>
`;
  fs.writeFileSync(path.join(dist, t + ".html"), html);
  console.log(`✓ ${t} → kt/dist/${t}.html (${(html.length / 1024).toFixed(0)} KB)`);
}

// index of every built topic
const entries = all.map((t) => { try { const d = JSON.parse(fs.readFileSync(path.join(topicsDir, t + ".json"), "utf8")); return { t, title: d.title, lede: d.lede, generated: d.generated }; } catch { return null; } })
  .filter((e) => e && fs.existsSync(path.join(dist, e.t + ".html"))).sort((a, b) => a.title.localeCompare(b.title));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
fs.writeFileSync(path.join(dist, "index.html"), `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>AirIQ KT</title>
<style>${css}
.kt-index{max-width:860px;margin:0 auto;padding:48px 24px}.kt-index a.topic{display:block;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px 20px;margin:12px 0;color:inherit;text-decoration:none}.kt-index a.topic:hover{border-color:var(--accent)}.kt-index a.topic b{font-size:18px;color:var(--accent)}.kt-index a.topic span{display:block;color:var(--muted);font-size:14.5px}</style></head>
<body><main class="kt-index"><h1>AirIQ KT</h1><p class="kt-lede">One interactive page per feature: plain words, clickable diagrams, rules, code and who to ask. Make a new one with <code>/kt &lt;topic&gt;</code> in Claude Code or Cursor.</p>
${entries.map((e) => `<a class="topic" href="${e.t}.html"><b>${esc(e.title)}</b><span>${esc(e.lede)}</span><span>Generated ${esc(e.generated)}</span></a>`).join("\n")}
</main></body></html>`);
console.log(`✓ index → kt/dist/index.html (${entries.length} topic${entries.length === 1 ? "" : "s"})`);
process.exit(failed ? 1 : 0);

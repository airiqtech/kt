/* KT engine: renders a topic page from window.KT_DATA (topics/<topic>.json).
   Block types: h3 p callout list olist formula table tldr glossary gotchas readOrder people
                serviceMap flow stateMachine widget.  Schema: engine/SCHEMA.md
   Topic plugins call KT.registerWidget(name, (el, config, KT) => {...}). */
(function () {
  const KT = (window.KT = { widgets: {} });
  KT.registerWidget = (name, fn) => { KT.widgets[name] = fn; };

  // ---------- helpers ----------
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function inline(s) {
    if (s == null) return "";
    let h = esc(s);
    h = h.replace(/`([^`]+)`/g, "<code>$1</code>");
    h = h.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    h = h.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, t, l) => `<dfn data-t="${t.trim().toLowerCase()}">${l || t}</dfn>`);
    return h;
  }
  KT.inline = inline;
  KT.esc = esc;
  KT.rs = (n) => (n < 0 ? "−" : "") + "₹" + Math.abs(Math.round(n)).toLocaleString("en-IN");
  function h(tag, attrs, html) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) { if (k === "class") e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
    if (html != null) e.innerHTML = html;
    return e;
  }
  KT.h = h;
  const NS = "http://www.w3.org/2000/svg";
  function s(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  KT.svg = s;
  const src = (t) => (t ? h("div", { class: "kt-src" }, inline(t)) : null);
  function append(parent, ...kids) { kids.forEach((k) => k && parent.appendChild(k)); return parent; }

  // ---------- simple blocks ----------
  const R = {};
  R.h3 = (b) => h("h3", null, inline(b.text));
  R.p = (b) => append(h("div"), h("p", null, inline(b.text)), src(b.src));
  R.callout = (b) => {
    const lbl = b.kind === "docs" ? '<span class="lbl">Docs ≠ code</span>' : "";
    return h("div", { class: "kt-callout " + (b.kind || "") }, lbl + (b.title ? `<b>${inline(b.title)}</b> ` : "") + inline(b.text) + (b.src ? `<div class="kt-src">${inline(b.src)}</div>` : ""));
  };
  const listOf = (tag) => (b) => {
    const l = h(tag);
    b.items.forEach((i) => l.appendChild(h("li", null, inline(i))));
    return append(h("div"), l, src(b.src));
  };
  R.list = listOf("ul");
  R.olist = listOf("ol");
  R.tldr = (b) => { const c = h("div", { class: "kt-card" }); const l = h("ul", { class: "kt-tldr" }); b.items.forEach((i) => l.appendChild(h("li", null, inline(i)))); c.appendChild(l); return c; };
  R.formula = (b) => append(h("div", { class: "kt-card kt-formula" }, b.lines.map((l) => `<code>${esc(l)}</code>`).join("<br>")), src(b.src));
  R.table = (b) => {
    const wrap = h("div");
    if (b.caption) wrap.appendChild(h("div", { class: "kt-caption" }, inline(b.caption)));
    const t = h("table");
    t.appendChild(h("tr", null, b.columns.map((c) => `<th>${inline(c)}</th>`).join("")));
    b.rows.forEach((r) => t.appendChild(h("tr", null, r.map((c) => `<td>${inline(c)}</td>`).join(""))));
    wrap.appendChild(t);
    return append(wrap, src(b.src));
  };
  R.gotchas = (b) => {
    const w = h("div", { class: "kt-gotchas" });
    b.items.forEach((g) => w.appendChild(h("div", { class: "kt-callout g " + (g.kind || "") }, (g.kind === "docs" ? '<span class="lbl">Docs ≠ code</span>' : "") + `<b>${inline(g.title)}</b> ${inline(g.text)}` + (g.src ? `<div class="kt-src">${inline(g.src)}</div>` : ""))));
    return w;
  };
  R.readOrder = (b) => { const l = h("ol"); b.items.forEach((i) => l.appendChild(h("li", null, `<code>${esc(i.path)}</code>: ${inline(i.why)}`))); return l; };
  R.people = (b) => R.table({ columns: ["Area", "Most commits (git usernames)"], rows: b.rows.map((r) => [r.area, r.who]), caption: b.caption });
  R.glossary = () => {
    const dl = h("dl", { class: "kt-gloss", id: "kt-glosslist" });
    Object.keys(KT.data.glossary).sort((a, b) => a.localeCompare(b)).forEach((k) => {
      const gi = h("div", { class: "gi" });
      gi.dataset.k = k;
      gi.append(h("dt", null, esc(k.charAt(0).toUpperCase() + k.slice(1))), h("dd", null, inline(KT.data.glossary[k])));
      dl.appendChild(gi);
    });
    return dl;
  };
  R.widget = (b) => {
    const el = h("div", { class: "kt-widget" });
    const fn = KT.widgets[b.name];
    if (!fn) { el.innerHTML = `<b>Missing widget:</b> <code>${esc(b.name)}</code>`; return el; }
    setTimeout(() => fn(el, b.config || {}, KT), 0);
    return el;
  };

  // ---------- service map ----------
  R.serviceMap = (b) => {
    const W = b.width || 1000, H = b.height || 560;
    const wrap = h("div", { class: "kt-map" });
    const canvas = h("div", { class: "canvas" });
    const panel = h("div", { class: "panel" });
    wrap.append(canvas, panel);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" });
    canvas.appendChild(svg);
    const defs = s("defs");
    [["a-m", "var(--muted)"], ["a-h", "var(--accent)"]].forEach(([id, c]) => {
      const m = s("marker", { id: id + b._uid, viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" });
      m.appendChild(s("path", { d: "M0,0 L10,5 L0,10 z", style: `fill:${c}` }));
      defs.appendChild(m);
    });
    svg.appendChild(defs);
    const nodes = {};
    b.nodes.forEach((n) => {
      const lines = [n.label].concat(n.sub ? [n.sub] : []);
      const w = n.w || Math.max(130, n.label.length * 11 + 34, (n.sub || "").length * 8 + 30);
      const hh = n.sub ? 64 : 46;
      nodes[n.id] = Object.assign({}, n, { w, h: hh });
    });
    const clip = (a, bb) => { // point on a's border toward bb
      const dx = bb.x - a.x, dy = bb.y - a.y;
      const t = Math.min(a.w / 2 / Math.abs(dx || 1e-9), a.h / 2 / Math.abs(dy || 1e-9));
      return [a.x + dx * t, a.y + dy * t];
    };
    const gE = s("g"), gN = s("g"), gL = s("g");
    svg.append(gE, gN, gL);
    const edgeEls = [];
    b.edges.forEach((e, i) => {
      const A = nodes[e.from], B = nodes[e.to];
      const twin = b.edges.some((o) => o.from === e.to && o.to === e.from);
      let [x1, y1] = clip(A, B), [x2, y2] = clip(B, A);
      if (twin) { const len = Math.hypot(x2 - x1, y2 - y1), ox = (-(y2 - y1) / len) * 9, oy = ((x2 - x1) / len) * 9; x1 += ox; y1 += oy; x2 += ox; y2 += oy; }
      const line = s("line", { x1, y1, x2, y2, class: "edge", "marker-end": `url(#a-m${b._uid})` });
      gE.appendChild(line);
      let lbl = null;
      if (e.label) {
        const mx = (x1 + x2) / 2 + (e.dx || 0), my = (y1 + y2) / 2 + (e.dy || 0) - 4;
        lbl = s("text", { x: mx, y: my, class: "elabel" }, e.label);
        lbl.addEventListener("click", (ev) => { ev.stopPropagation(); selectEdge(i); });
        gL.appendChild(lbl);
      }
      edgeEls.push({ e, line, lbl });
    });
    const nodeEls = {};
    Object.values(nodes).forEach((n) => {
      const g = s("g", { class: "node " + (n.kind || ""), tabindex: "0" });
      g.appendChild(s("rect", { x: n.x - n.w / 2, y: n.y - n.h / 2, width: n.w, height: n.h, rx: n.kind === "person" ? n.h / 2 : 9 }));
      g.appendChild(s("text", { x: n.x, y: n.y + (n.sub ? -4 : 7) }, n.label));
      if (n.sub) g.appendChild(s("text", { x: n.x, y: n.y + 19, class: "sub" }, n.sub));
      g.addEventListener("click", (ev) => { ev.stopPropagation(); select(n.id); });
      g.addEventListener("keydown", (ev) => { if (ev.key === "Enter") select(n.id); });
      gN.appendChild(g);
      nodeEls[n.id] = g;
    });
    const routes = (e) => (e.routes && e.routes.length ? e.routes : e.label ? [e.label] : []);
    const rlist = (e) => routes(e).map((r) => `<span class="rt"><code>${esc(r)}</code></span>`).join("");
    function setHot(edgeIdx, nodeIds) {
      edgeEls.forEach(({ line, lbl }, i) => {
        const on = edgeIdx.includes(i);
        line.setAttribute("class", "edge" + (on ? " hot" : edgeIdx.length ? " dim" : ""));
        line.setAttribute("marker-end", `url(#${on ? "a-h" : "a-m"}${b._uid})`);
        if (lbl) lbl.setAttribute("class", "elabel" + (on ? " hot" : edgeIdx.length ? " dim" : ""));
      });
      Object.entries(nodeEls).forEach(([id, g]) => {
        const base = "node " + (nodes[id].kind || "");
        g.setAttribute("class", base + (nodeIds && nodeIds[0] === id ? " sel" : "") + (nodeIds && !nodeIds.includes(id) ? " dim" : ""));
      });
    }
    function select(id) {
      const n = nodes[id];
      const idx = [], ids = [id];
      edgeEls.forEach(({ e }, i) => { if (e.from === id || e.to === id) { idx.push(i); ids.push(e.from === id ? e.to : e.from); } });
      setHot(idx, ids);
      const out = b.edges.filter((e) => e.from === id), inn = b.edges.filter((e) => e.to === id);
      const info = n.info || {};
      let html = `<h4>${esc(n.label)}</h4><div>${inline(info.about || n.sub || "")}</div>`;
      if (out.length) html += `<div class="k">Calls</div><ul>${out.map((e) => `<li><b>${esc(nodes[e.to].label)}</b>${rlist(e)}</li>`).join("")}</ul>`;
      if (inn.length) html += `<div class="k">Called by</div><ul>${inn.map((e) => `<li><b>${esc(nodes[e.from].label)}</b>${rlist(e)}</li>`).join("")}</ul>`;
      if (info.files) html += `<div class="k">Code</div><ul>${info.files.map((f) => `<li><code>${esc(f)}</code></li>`).join("")}</ul>`;
      if (info.people) html += `<div class="k">Who to ask</div><div>${inline(info.people)}</div>`;
      panel.innerHTML = html;
      bindTips(panel);
    }
    function selectEdge(i) {
      const e = b.edges[i];
      setHot([i], [e.from, e.to]);
      panel.innerHTML = `<h4>${esc(nodes[e.from].label)} → ${esc(nodes[e.to].label)}</h4>${e.about ? `<div>${inline(e.about)}</div>` : ""}<div class="k">Routes</div><ul>${routes(e).map((r) => `<li><code>${esc(r)}</code></li>`).join("")}</ul>`;
    }
    function reset() { setHot([], null); panel.innerHTML = `<h4>Click a box</h4><div>${inline(b.hint || "Click any service to see what it calls, who calls it, its code and who to ask. Click an arrow label for its routes.")}</div>`; }
    svg.addEventListener("click", reset);
    reset();
    if (b.start) select(b.start);
    const outer = h("div");
    outer.appendChild(wrap);
    if (b.caption) outer.appendChild(h("div", { class: "kt-caption" }, inline(b.caption)));
    return outer;
  };

  // ---------- flow player ----------
  R.flow = (b) => {
    const box = h("div", { class: "kt-flow" });
    if (b.title) box.appendChild(h("div", { class: "kt-hint" }, inline(b.title)));
    const tabs = h("div", { class: "tabs" });
    const grid = h("div", { class: "grid" });
    const left = h("div"), side = h("div", { class: "side" });
    grid.append(left, side);
    box.append(tabs, grid);
    let si = 0, cur = 0, timer = null;
    const lanes = b.lanes, W = 900, n = lanes.length;
    const laneX = (id) => { const i = lanes.findIndex((l) => l.id === id); return n === 1 ? W / 2 : 110 + i * ((W - 220) / (n - 1)); };
    b.scenarios.forEach((sc, i) => {
      const bt = h("button", null, esc(sc.name));
      bt.addEventListener("click", () => { stop(); si = i; cur = 0; draw(); });
      tabs.appendChild(bt);
    });
    function draw() {
      [...tabs.children].forEach((c, i) => c.classList.toggle("on", i === si));
      const sc = b.scenarios[si], steps = sc.steps;
      const rowH = 56, top = 86, H = top + steps.length * rowH + 16;
      const svg = s("svg", { viewBox: `0 0 ${W} ${H}` });
      const defs = s("defs");
      [["fm", "var(--muted)"], ["fa", "var(--accent)"], ["fb", "var(--bad)"]].forEach(([id, c]) => {
        const m = s("marker", { id: id + b._uid, viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" });
        m.appendChild(s("path", { d: "M0,0 L10,5 L0,10 z", style: `fill:${c}` }));
        defs.appendChild(m);
      });
      svg.appendChild(defs);
      lanes.forEach((l) => {
        const x = laneX(l.id);
        svg.appendChild(s("line", { x1: x, y1: 50, x2: x, y2: H - 8, class: "laneline" }));
        const g = s("g", { class: "lanehead" });
        const w = Math.max(140, l.label.length * 10 + 30);
        g.append(s("rect", { x: x - w / 2, y: 10, width: w, height: 42, rx: 8 }), s("text", { x, y: 37 }, l.label));
        svg.appendChild(g);
      });
      steps.forEach((st, i) => {
        const y = top + i * rowH + 18;
        const cls = ["step", i > cur ? "future" : "", i === cur ? "cur" : "", st.result === "fail" ? "fail" : "", st.result === "pass" ? "pass" : ""].join(" ");
        const g = s("g", { class: cls });
        const x1 = laneX(st.from), x2 = laneX(st.to);
        let nx;
        if (st.from === st.to) {
          const w = Math.min(W - 60, st.label.length * 8.9 + 36);
          let rx = x1 - w / 2; rx = Math.max(30, Math.min(W - 10 - w, rx));
          g.append(s("rect", { x: rx, y: y - 18, width: w, height: 36, rx: 8 }), s("text", { x: rx + w / 2, y: y + 6 }, st.label));
          nx = rx - 14;
        } else {
          const mk = st.result === "fail" ? "fb" : i === cur ? "fa" : "fm";
          const dir = x2 > x1 ? 1 : -1;
          g.append(s("line", { x1: x1 + dir * 6, y1: y + 6, x2: x2 - dir * 6, y2: y + 6, "marker-end": `url(#${mk}${b._uid})`, style: st.reply ? "stroke-dasharray:5 4" : "" }));
          g.append(s("text", { x: (x1 + x2) / 2, y: y - 4 }, st.label));
          nx = Math.min(x1, x2) - 16;
        }
        g.append(s("circle", { cx: Math.max(16, nx), cy: y, r: 12, class: "num" }), s("text", { x: Math.max(16, nx), y: y + 4.5, class: "numt" }, String(i + 1)));
        g.addEventListener("click", () => { stop(); cur = i; draw(); });
        svg.appendChild(g);
      });
      left.innerHTML = "";
      left.appendChild(svg);
      const st = steps[cur];
      const badge = st.result === "pass" ? '<span class="badge pass">PASS</span>' : st.result === "fail" ? '<span class="badge fail">REFUSED</span>' : "";
      let html = `<div class="cnt">Step ${cur + 1} of ${steps.length}</div><h4>${esc(st.label)} ${badge}</h4><div>${inline(st.note || "")}</div>`;
      if (st.code) html += `<div class="kt-src" style="margin-top:6px">${inline(st.code)}</div>`;
      if (sc.state) {
        const keys = Object.keys(sc.state.before || {});
        const showAfter = cur === steps.length - 1 && sc.state.after;
        html += `<table class="state"><tr><th></th><th>Before</th>${showAfter ? "<th>After</th>" : ""}</tr>${keys.map((k) => `<tr><td>${esc(k)}</td><td>${inline(sc.state.before[k])}</td>${showAfter ? `<td>${inline(sc.state.after[k] ?? sc.state.before[k])}</td>` : ""}</tr>`).join("")}</table>`;
      }
      if (cur === steps.length - 1 && sc.outcome) html += `<div class="outcome ${sc.ok === false ? "bad" : "ok"}">${inline(sc.outcome)}</div>`;
      side.innerHTML = html;
      const c = h("div", { class: "ctrls" });
      const mk = (t, f, dis) => { const x = h("button", { class: "kt-btn" }, t); if (dis) x.disabled = true; x.addEventListener("click", f); c.appendChild(x); };
      mk("◀ Back", () => { stop(); cur = Math.max(0, cur - 1); draw(); }, cur === 0);
      mk("Next ▶", () => { stop(); cur = Math.min(steps.length - 1, cur + 1); draw(); }, cur === steps.length - 1);
      mk(timer ? "❚❚ Pause" : "▶ Play", () => (timer ? (stop(), draw()) : play()));
      mk("⟲ Restart", () => { stop(); cur = 0; draw(); });
      side.appendChild(c);
      bindTips(side);
    }
    function play() {
      if (cur >= b.scenarios[si].steps.length - 1) cur = 0;
      timer = setInterval(() => { if (cur >= b.scenarios[si].steps.length - 1) { stop(); draw(); return; } cur++; draw(); }, 1500);
      draw();
    }
    function stop() { if (timer) clearInterval(timer); timer = null; }
    box.tabIndex = 0;
    box.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") { stop(); cur = Math.min(b.scenarios[si].steps.length - 1, cur + 1); draw(); } if (e.key === "ArrowLeft") { stop(); cur = Math.max(0, cur - 1); draw(); } });
    draw();
    const outer = h("div");
    outer.appendChild(box);
    if (b.caption) outer.appendChild(h("div", { class: "kt-caption" }, inline(b.caption)));
    return outer;
  };

  // ---------- state machine ----------
  R.stateMachine = (b) => {
    const box = h("div", { class: "kt-sm" });
    if (b.title) box.appendChild(h("div", { class: "kt-hint" }, inline(b.title)));
    let variant = b.variants ? b.variants[0].id : null, state = b.start, seen = new Set([b.start]), log = [];
    let sel = null;
    if (b.variants) {
      sel = h("select");
      b.variants.forEach((v) => sel.appendChild(h("option", { value: v.id }, esc(v.label))));
      sel.addEventListener("change", () => { variant = sel.value; reset(); });
      const lab = h("div", { class: "kt-hint" }, inline(b.variantLabel || "Type"));
      box.append(lab, sel);
    }
    const chips = h("div", { class: "chips" }), body = h("div");
    box.append(chips, body);
    const stById = Object.fromEntries(b.states.map((x) => [x.id, x]));
    function reset() { state = b.start; seen = new Set([b.start]); log = []; draw(); }
    function draw() {
      chips.innerHTML = "";
      b.states.forEach((x, i) => {
        const c = h("span", { class: "chip" + (x.id === state ? " on" : seen.has(x.id) ? " seen" : "") }, esc(x.label));
        c.title = "Jump to " + x.label;
        c.addEventListener("click", () => { state = x.id; seen.add(x.id); log.push("Jumped to " + x.label); draw(); });
        chips.appendChild(c);
        if (i < b.states.length - 1) chips.appendChild(h("span", { class: "kt-hint" }, "·"));
      });
      const st = stById[state], v = b.variants ? b.variants.find((x) => x.id === variant) : null;
      let html = `<div class="desc"><b>${esc(st.label)}.</b> ${inline(st.desc || "")}</div>`;
      const eff = v && v.effects && v.effects[state];
      if (eff) html += `<div class="effect">${inline(eff)}</div>`;
      body.innerHTML = html;
      const acts = h("div", { class: "acts" });
      const ts = b.transitions.filter((t) => t.from === state && (!t.only || t.only.includes(variant)));
      ts.forEach((t) => {
        const bt = h("button", null, esc(t.action));
        bt.title = t.desc || "";
        bt.addEventListener("click", () => { state = t.to; seen.add(t.to); log.push(`${t.action}${t.actor ? " (" + t.actor + ")" : ""}: ${t.desc || ""}`); draw(); });
        acts.appendChild(bt);
      });
      if (!ts.length) acts.appendChild(h("span", { class: "kt-hint" }, "End state."));
      const rs = h("button", { class: "ghost" }, "⟲ Start over");
      rs.addEventListener("click", reset);
      acts.appendChild(rs);
      body.appendChild(acts);
      if (log.length) body.appendChild(h("div", { class: "log" }, log.map((l, i) => `${i + 1}. ${inline(l)}`).join("<br>")));
      bindTips(body);
    }
    draw();
    const outer = h("div");
    outer.appendChild(box);
    if (b.caption) outer.appendChild(h("div", { class: "kt-caption" }, inline(b.caption)));
    return outer;
  };

  // ---------- tooltips ----------
  let tip;
  function bindTips(root) {
    root.querySelectorAll("dfn[data-t]").forEach((el) => {
      if (el._b) return;
      el._b = 1;
      const d = KT.data.glossary[el.dataset.t];
      if (!d) { el.style.borderBottom = "0"; el.style.cursor = "auto"; return; }
      el.addEventListener("mouseenter", () => { tip.innerHTML = inline(d); tip.classList.add("on"); });
      el.addEventListener("mousemove", (e) => { tip.style.left = Math.min(e.clientX + 14, innerWidth - 360) + "px"; tip.style.top = e.clientY + 16 + "px"; });
      el.addEventListener("mouseleave", () => tip.classList.remove("on"));
    });
  }
  KT.bindTips = bindTips;

  // ---------- page ----------
  KT.render = function () {
    const d = (KT.data = window.KT_DATA);
    d.glossary = Object.fromEntries(Object.entries(d.glossary || {}).map(([k, v]) => [k.toLowerCase(), v]));
    document.title = "KT: " + d.title;
    const layout = h("div", { class: "kt-layout" });
    const nav = h("nav", { class: "kt-nav" }, `<div class="brand">AirIQ KT</div><div class="sub">${esc(d.title)} · ${esc(d.generated)}</div>`);
    const search = h("input", { type: "search", placeholder: "Search glossary & gotchas…" });
    nav.appendChild(search);
    const main = h("main", { class: "kt-main" }, `<h1>${esc(d.title)}</h1><p class="kt-lede">${inline(d.lede)}</p>`);
    let uid = 0;
    d.sections.forEach((sec) => {
      nav.appendChild(h("a", { href: "#" + sec.id }, esc(sec.title)));
      const el = h("section", { class: "kt-section", id: sec.id }, `<h2>${esc(sec.title)}</h2>`);
      const body = h("div", { class: "kt-body" });
      sec.blocks.forEach((b) => {
        const fn = R[b.type];
        b._uid = "u" + uid++;
        body.appendChild(fn ? fn(b) : h("div", { class: "kt-callout docs" }, "Unknown block type: " + esc(b.type)));
      });
      el.appendChild(body);
      el.querySelector("h2").addEventListener("click", () => el.classList.toggle("closed"));
      main.appendChild(el);
    });
    main.appendChild(h("footer", { class: "kt-foot" }, `Generated ${esc(d.generated)} from: ${d.sources.map((x) => `${esc(x.repo)} <code>${esc(x.ref)} ${esc(x.commit)}</code>`).join(" · ")}.<br>Regenerate with <code>/kt ${esc(d.topic)}</code> in Claude Code or Cursor.`));
    layout.append(nav, main);
    document.body.innerHTML = "";
    document.body.appendChild(layout);
    tip = h("div", { id: "kt-tip" });
    document.body.appendChild(tip);
    bindTips(main);
    setTimeout(() => bindTips(main), 50);
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      document.querySelectorAll("#kt-glosslist .gi").forEach((n) => n.classList.toggle("hidden", !!q && !n.textContent.toLowerCase().includes(q)));
      document.querySelectorAll(".kt-gotchas .g").forEach((n) => n.classList.toggle("hidden", !!q && !n.textContent.toLowerCase().includes(q)));
      if (q) document.querySelectorAll(".kt-section").forEach((x) => { if (x.querySelector("#kt-glosslist,.kt-gotchas")) x.classList.remove("closed"); });
    });
    const links = [...nav.querySelectorAll("a")];
    const obs = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) links.forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + en.target.id)); }), { rootMargin: "-20% 0px -70% 0px" });
    document.querySelectorAll(".kt-section").forEach((x) => obs.observe(x));
  };
})();

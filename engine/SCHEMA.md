# KT topic schema

A topic is `kt/topics/<topic>.json`, plus an optional `kt/topics/<topic>.widgets.js`.
`node kt/build.mjs <topic>` checks it and writes one self-contained page, `kt/dist/<topic>.html`.
Reference topic: `kt/topics/credit.json` and `credit.widgets.js`. Copy its shape.

## Top level

```json
{
  "topic": "credit",                       // file name, used in "/kt credit"
  "title": "Credit",
  "generated": "4 Dec 2026",
  "lede": "One or two sentences: what this page covers and for whom.",
  "sources": [{ "repo": "lenden", "ref": "origin/staging", "commit": "a8aa051" }],
  "glossary": { "term": "Definition. Inline markup allowed." },
  "sections": [{ "id": "tldr", "title": "TL;DR", "blocks": [ ... ] }]
}
```

## Inline markup (any text field)

`` `code` `` · `**bold**` · `[[term]]` or `[[term|shown text]]`: a hover definition; the term must be
in `glossary` (the build fails otherwise).

## Blocks

Every block may have `src` (a code reference shown small underneath) and most may have `caption`.

| type | fields | use |
|---|---|---|
| `tldr` | `items[]` | Three bullets at the top |
| `h3` | `text` | Sub-heading |
| `p` | `text` | Paragraph |
| `callout` | `text`, `title?`, `kind?` (`info`, `docs`) | Aside. `docs` = code disagrees with docs |
| `list` / `olist` | `items[]` | Bullets / numbered rules |
| `formula` | `lines[]` | Monospace rules such as `available = …` |
| `table` | `columns[]`, `rows[][]` | Every row has as many cells as columns |
| `serviceMap` | `nodes[]`, `edges[]`, `width?`, `height?`, `start?`, `hint?` | Clickable map of services |
| `flow` | `lanes[]`, `scenarios[]`, `title?` | Step-through sequence player |
| `stateMachine` | `states[]`, `transitions[]`, `start`, `variants?`, `variantLabel?` | Clickable lifecycle |
| `widget` | `name`, `config?` | A topic plugin from `<topic>.widgets.js` |
| `gotchas` | `items[]` of `{title, text, kind?, src?}` | `kind: "docs"` for docs-vs-code |
| `glossary` | none | Renders `glossary` |
| `readOrder` | `items[]` of `{path, why}` | Code reading order |
| `people` | `rows[]` of `{area, who}` | From git history |

### serviceMap

```json
{ "type": "serviceMap", "width": 1000, "height": 610, "start": "lenden",
  "nodes": [{ "id": "lenden", "label": "lenden", "sub": "account · ledger", "kind": "core",
              "x": 560, "y": 370, "w": 310,
              "info": { "about": "…", "files": ["repo/path"], "people": "…" } }],
  "edges": [{ "from": "aarakshan", "to": "lenden", "label": "pay · refund",
              "routes": ["POST /internal/payment/split"], "dx": 95, "dy": 0 }] }
```

`kind`: `core` (the feature's home, highlighted), `person` (pill shape), or omit. `x`,`y` are centres in
the `width`×`height` box; keep about 60px between boxes. Keep edge `label`s short (2 to 3 words);
put full routes in `routes`. `dx`/`dy` nudge a label off a line.

### flow

```json
{ "type": "flow",
  "lanes": [{ "id": "ag", "label": "Agent · gaganyan" }, { "id": "le", "label": "lenden" }],
  "scenarios": [{ "name": "Over the limit", "ok": false,
    "state": { "before": { "Balance": "−₹40,000" }, "after": { "Balance": "…" } },
    "outcome": "Shown on the last step.",
    "steps": [{ "from": "ag", "to": "le", "label": "POST /pay", "note": "…", "code": "repo `path:line`",
                "result": "pass|fail", "reply": true }] }] }
```

`from == to` draws a box on that lane (an internal step). `reply: true` draws a dashed return arrow.
Write 3 to 6 scenarios: the happy path and each way it is refused, with real numbers.

### stateMachine

```json
{ "type": "stateMachine", "start": "NONE",
  "states": [{ "id": "PENDING", "label": "PENDING", "desc": "…" }],
  "transitions": [{ "from": "NONE", "to": "PENDING", "action": "Raise", "actor": "agent", "desc": "POST /x",
                    "only": ["TEMP"] }],
  "variants": [{ "id": "TEMP", "label": "…", "effects": { "APPROVED": "What happens for this variant" } }] }
```

### widget (topic plugin)

For a simulator that needs real logic (a balance calculator, a calendar), write
`<topic>.widgets.js`:

```js
KT.registerWidget("myWidget", function (el, config, KT) {
  // KT.h(tag, attrs, html), KT.svg(tag, attrs, text), KT.inline(text), KT.esc(text),
  // KT.rs(rupees) → "−₹1,30,000", KT.bindTips(el) after adding [[term]] links.
  el.innerHTML = "…";
});
```

Use the shared classes so it matches: `kt-cards` (stat cards), `kt-btns`, `kt-log`, `kt-bar`,
`kt-pill PAID|OVERDUE|UNPAID|ACTIVE`, `kt-cal`. Mirror the code's rules exactly and name the
functions you mirrored in a comment at the top and in each log line.

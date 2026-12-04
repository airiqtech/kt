# KT: interactive feature explainers

One page per feature: plain words, clickable service map, step-through flows, simulators, rules,
code references and who to ask. Generated from the repos with `/kt <topic>` in Claude Code or Cursor.

## Set up (once)

1. Put this folder next to your repos (the folder that holds `lenden/`, `aarakshan/`, `karyalay/`…):
   `git clone git@github.com:airiqtech/kt.git` inside that folder.
2. `bash kt/install.sh`
3. Node.js 18+ (`node -v`).

## Make a page

Open the folder that holds your repos in Claude Code or Cursor, then:

```
/kt bnpl
```

**If the page already exists** on `main`, /kt doesn't rewrite it. It builds and opens the published
page, and tells you whether the code has changed since it was made. `/kt bnpl refresh` updates it.
If someone has a `kt/bnpl` branch, /kt tells you who is writing it.

**If it's new**, it reads each repo's `origin/staging`, writes `kt/topics/bnpl.json`, builds
`kt/dist/bnpl.html` and opens it. Work on a branch named `kt/bnpl` and push it early, so others see
the topic is taken. Check the page, especially the "Docs ≠ code" notes, then open a PR with the
topic file so the feature's owner can review it.

Rebuild by hand: `node kt/build.mjs` (all topics) or `node kt/build.mjs bnpl`.

## Layout

| Path | What |
|---|---|
| `commands/kt.md` | The `/kt` instructions (install.sh links it into `.claude/` and `.cursor/`) |
| `engine/` | Look and interactive parts, shared by every page. `SCHEMA.md` is the content format |
| `topics/<topic>.json` | A page's content |
| `topics/<topic>.widgets.js` | Optional simulators for that page |
| `build.mjs` | Validates and builds `dist/<topic>.html` (one self-contained file) and `dist/index.html` |

Reference page: `topics/credit.json`.

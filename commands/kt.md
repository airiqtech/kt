---
description: Make a KT page (plain-language PRD + interactive diagrams) for one AirIQ feature, across all repos
argument-hint: <topic> [refresh]  e.g. credit, bnpl, deposit, refund, gst-claim
---

# /kt: knowledge-transfer page for one feature

Topic: **$ARGUMENTS**
(If `$ARGUMENTS` was not filled in, the topic is the text typed after `/kt`. If there is none, ask for it.
If the word `refresh` follows the topic, skip the shortcut in step 0 and update the existing page.)

## 0. Does the page already exist?

Do this before any research. A finished page saves the user an hour.

1. `git -C kt fetch --quiet origin`, then list the published topics with their titles:
   `git -C kt ls-tree --name-only origin/main topics/ | grep '\.json$'` and, for each,
   `git -C kt show origin/main:topics/<t>.json | head -c 300` to read its `title`.
2. **Same feature under another name?** (`bnpl` vs `pay-later`, `deposit` vs `topup`.) If one
   matches, tell the user and use that name.
3. **Published** (`origin/main:topics/<topic>.json` exists) and no `refresh`: do **not** research or
   rewrite it. Give them the page:
   - If `kt/topics/<topic>.json` has local edits (`git -C kt status --porcelain topics/`), build those and
     say so. Otherwise take the published copy without touching anything else:
     `git -C kt checkout origin/main -- topics/<topic>.json` (and `topics/<topic>.widgets.js` if it
     exists on origin/main).
   - `node kt/build.mjs <topic>`, then open `kt/dist/<topic>.html`.
   - **Is it still current?** For each `readOrder` path (`<repo>/<file>`), using that repo's commit
     from `sources`: `git -C <repo> log --oneline <commit>..origin/staging -- <file>`.
   - Reply with: the page path, its `generated` date and the commits it was built from, the TL;DR,
     and either "the code it describes has not changed since" or the commits that touched it
     ("3 commits to lenden credit since, e.g. `abc123 change lock time`; run `/kt <topic> refresh`
     to update it"). Then stop.
4. **Someone is writing it:** if a branch `origin/kt/<topic>` exists, show who and when
   (`git -C kt log -1 --format='%an, %ar' origin/kt/<topic>`) and suggest asking them or waiting for
   their PR. Continue only if the user says so.
5. **`refresh`:** start from the published JSON, re-check every claim against current staging, change
   only what changed, and update `generated` and `sources`.
6. Otherwise it is new: carry on with step 1. Suggest the user creates and pushes the branch
   `kt/<topic>` early so others see it is taken.

You are writing for a developer or PM who is new to this feature and probably new to the airline
industry. They should finish the page able to explain the feature, find the code, and know whom to
ask. Write in plain words. Explain every airline, finance or internal term the first time it appears.

## 1. Where to look

The workspace root holds one folder per service, each its own git repo:

| Repo | What it is |
|---|---|
| aarakshan | Bookings and orders (flight booking lifecycle, refunds, charges) |
| lenden | Money: the agent account, payments, credit, deposits, ledger, statements |
| pehchan | Users, agents, categories, login, JWT |
| gaganyan | Agent-facing portal (Next.js) |
| karyalay | Staff/admin portal (Next.js) |
| sharedComponentsUI | UI components shared by gaganyan and karyalay |
| udaan, vayu, gati | Supplier and airline integrations |
| sandesh | Email/notification templates and sending |
| adhikar | Access control (who may call what) |
| pehredaar | API test cases |
| aag | Shared Go libraries (logging, cron runner, http) |

Other folders exist; include any that the search turns up.

First run `git -C <repo> fetch --quiet origin` for each repo you will read, so staging is current.

**Read what is deployed, not what is checked out.** For each repo, use `origin/staging`
(else `origin/uat`, else `origin/main`) without changing the checkout:

- search: `git -C <repo> grep -n -i -E '<terms>' origin/staging -- ':!*test*'`
- read: `git -C <repo> show origin/staging:<path>`
- history: `git -C <repo> log origin/staging --format='%h %ad %an %s' --date=short -- <paths>`

Record each repo's ref and short commit for the footer.

## 2. How to research

1. Find the feature's own folder or package and its design docs (`docs/`, `architecture.md`,
   README, `docs/superpowers/specs|plans`). Read them first for the *why*.
2. **Code wins over docs.** Then read the code and check every rule the docs state. When the code
   differs, say so on the page ("The spec says 95%; since #280 the code locks above ₹500").
   Recent commit messages often explain the change.
3. Find every caller across repos: HTTP clients, routes, UI screens, cron jobs, emails.
4. Note jobs that run outside git (EventBridge → Lambda calling `/internal/...` routes).
5. Owners: `git shortlog -sn --since=<6 months ago> origin/staging -- <feature paths>` per repo.

**Never** open, quote or summarise `.env` files, keys, tokens, passwords or connection strings,
even when they are committed.

## 3. The page: write content, not HTML

The look and every interactive part come from a fixed engine in `kt/engine/`. **Do not write HTML.**
Read `kt/engine/SCHEMA.md` first, then copy the shape of the reference topic `kt/topics/credit.json`.

Write `kt/topics/<topic>.json` with these sections, in this order (ids in brackets):

1. **TL;DR** (`tldr`): `tldr` block, three bullets a PM could repeat.
2. **In plain words** (`plain`): the problem, for whom, an everyday analogy, why it exists
   (say *inferred* when you did not read it), and what changed recently.
3. **Who is involved** (`who`): one `serviceMap` with every repo, screen, job and person involved,
   `info` on each node (about, files, people) and full `routes` on each edge.
4. **How it works**: one section per main flow. Each gets a `flow` with 3 to 6 scenarios (the happy
   path and each way it is refused or fails, with real numbers and real error codes) and/or a
   `stateMachine` for each lifecycle (statuses, requests). Under each, the rules as an `olist`.
5. **Try it**: when the feature has numbers or dates, a `widget` that simulates the real rules
   (write it in `kt/topics/<topic>.widgets.js`; see `credit.widgets.js`).
6. **Data** (`data`): tables, the columns that matter, units (paisa vs rupees) and signs.
7. **APIs, jobs, emails** (`apis`): tables.
8. **Gotchas** (`gotchas`): surprises, and every docs-vs-code disagreement with `kind: "docs"`.
9. **Glossary** (`glossary`): every term; link terms in text with `[[term]]`.
10. **Read the code in this order** (`read`): 6 to 10 files.
11. **Who to ask** (`ask`): `people`, from git history, labelled as git usernames.
12. **Open questions** (`open`): what the code could not answer.

Cite code as `repo path:line` in `src`/`code` fields. No claim without a source. Fill `sources` with each
repo's ref and short commit.

## 4. Build and check

1. `node kt/build.mjs <topic>`. It validates the JSON (block fields, table widths, lanes, states,
   glossary links, widget names) and writes `kt/dist/<topic>.html` and `kt/dist/index.html`.
   Fix every error it reports and build again.
2. Open `kt/dist/<topic>.html` and click through each map node, flow scenario and widget.

When done, reply with the page path, the five most important things the page says, and every place
where the code contradicted the docs. Remind them to commit the topic files on a branch named
`kt/<topic>` and open a PR.

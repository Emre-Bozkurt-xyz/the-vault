# Vault Agent Guide

> The operating contract for **every** coding agent in this repo: Codex, Claude
> Code, or anything else. Codex loads it automatically; Claude Code loads it
> through `CLAUDE.md`, which imports it. Keep agent-facing rules in this file,
> not in vendor-specific files or private agent memory, so every agent sees the
> same rules.

**Vault** is a self-hosted collaborative Markdown document platform (Next.js),
live at `https://vault.ems-place.com`, built by one developer for real use and
as a portfolio piece. It is not Obsidian and not a generic "vault" app. Treat it
as a production app: every push to `master` deploys. Repo `C:\Things\vault`.
Hub note for agents outside the repo: `.kb/projects/Vault` in the user's vault.

---

## 0. Start here

Read, in this order, before any non-trivial answer or edit:

1. **This file.**
2. **`docs/STATUS.md`**: what exists, what is in flight, what is next, what
   waits on the user, known issues. Short; read it whole.
3. **`docs/reference/invariants.md`**: what not to break.
4. **The reference doc for your area** in `docs/reference/` (map in §2): how
   that part works today. When it disagrees with a plan doc or your memory, it
   wins; when it disagrees with the code, the code wins and you fix the doc.
5. **The plan doc for your area** (map in §2), if it has one. Work left on a
   plan is in the "Open steps" table at its end.
6. **`.agents/SKILLS.md`**: if a row matches the task, read that skill first.

History is git: `git log --oneline -- <path>`. `docs/archive/` holds files
that are no longer maintained (the old changelog and progress tracker); do
not read it for current state and never add to it. Do not implement from
memory or assumptions; confirm specifics in the code.

---

## 1. The loop for a unit of work

1. Read as above; load any matching skill.
2. Inspect the current code and compare it with the docs.
3. Implement the smallest useful slice. Keep the app runnable after every
   meaningful change; no half-finished files across unrelated features.
4. Verify (§3).
5. Make the docs honest again (§6).
6. Summarize what changed, what you verified and what you could not, and what
   remains. End with the `Docs:` line (§6).
7. When the user asks to ship, commit, push and watch the deploy (§4).

---

## 2. Doc map

Paths are relative to `docs/`.

| Task | Read first |
|---|---|
| Current state, what is next, what waits on the user, known issues | `STATUS.md` |
| Why something is the way it is | `DECISIONS.md` |
| What not to break | `reference/invariants.md` |
| Tech stack, file map, env vars | `reference/tech-stack.md`, `reference/repo-structure.md`, `reference/environment.md` |
| Infra/deployment | `reference/deployment.md`; design: `02_ARCHITECTURE.md`, `06_DEPLOYMENT.md` |
| Database/schema | `reference/database.md`; design: `03_DATA_MODEL.md` |
| Auth/access control | `reference/auth.md`, `reference/permissions.md`; design: `04_AUTH_AND_PERMISSIONS.md` |
| Documents, public notes, friends | `reference/documents.md`, `reference/public-notes.md`, `reference/friends.md` |
| Editor/collaboration | `reference/editor.md`, `reference/collaboration.md`; design: `05_EDITOR_AND_COLLAB.md` |
| Workspace shell, admin and official docs | `reference/workspace-ui.md`, `reference/admin-and-official-docs.md` |
| Testing and verification notes | `reference/testing.md` |
| README/resume/portfolio polish | `08_RESUME_NOTES.md` |

`reference/` describes the code as it is now. The numbered `02`-`06` files are
the original designs: read them for intent, never for current behavior. A
doc that says "project-knowledge.md §N" means the file `project-knowledge.md`
now maps that section to.

Feature-area plans:

| Area | Plan |
|---|---|
| Markdown backbone | `09_MARKDOWN_PIVOT_PLAN.md` |
| Workspace UI/shell | `10_WORKSPACE_UI_REVAMP_PLAN.md` |
| Assets and library | `11_ASSET_STORAGE_AND_LIBRARY_PLAN.md` |
| Media library, folders, Bin, share links | `26_MEDIA_LIBRARY_AND_FOLDERS_PLAN.md` |
| Extension registry (core vs extension boundary) | `12_EXTENSION_REGISTRY_PLAN.md` |
| Extension SDK, host, lazy loading | `23_EXTENSION_SDK_PLAN.md` |
| Writing or changing one extension | `../extensions/README.md` and the `create-extension` skill |
| Settings modal, extension browser | `13_SETTINGS_AND_EXTENSION_BROWSER_PLAN.md` |
| Metadata, tags, search | `14_METADATA_TAGS_SEARCH_PLAN.md` |
| MCP integration | `15_MCP_INTEGRATION_PLAN.md` |
| Agent extension actions | `16_AGENT_EXTENSION_ACTIONS_PLAN.md` |
| Polish, hardening, CSS snippets | `17_POLISH_AND_CSS_SNIPPETS_PLAN.md` |
| Editor slash commands | `18_EDITOR_SLASH_COMMANDS_PLAN.md` |
| Calc extension | `19_CALC_EXTENSION_PLAN.md` |
| Dictionary extension | `20_DICTIONARY_EXTENSION_PLAN.md` |
| Definition authoring and previews | `21_DEFINITION_AUTHORING_AND_PREVIEWS_PLAN.md` |
| Code highlighting, formatting, execution | `22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` |
| Tasks, agenda, inbox, boards | `24_TASKS_AND_AGENDA_PLAN.md` |
| Performance and resource usage | `25_PERFORMANCE_AND_RESOURCE_USAGE_PLAN.md` |
| Desktop app (Tauri shell, `desktop/`) | `27_DESKTOP_APP_PLAN.md` |
| Live updates (event bus, `/api/events`, TanStack caches) | `29_LIVE_UPDATES_PLAN.md` |
| Agent knowledge base (`.kb` folder, hidden dot folders, MCP onboarding) | `30_AGENT_KNOWLEDGE_BASE_PLAN.md` |
| Folder templates (`.template` documents), template macros | `31_FOLDER_TEMPLATES_PLAN.md` |
| Kitchen extension (pantries, ingredient cards, meal ideas) | `32_KITCHEN_PLAN.md` |
| Kitchen second pass (phone layout, item sheet, shopping, adding) | `33_KITCHEN_POLISH_PLAN.md` |
| Snippet authoring (`:scope`, themes, Live parity, notes, seeing the result) | `34_SNIPPET_AUTHORING_PLAN.md` |
| Live mode structure (block wrappers, one stylesheet for Live and Read) | `35_LIVE_BLOCK_ARCHITECTURE_PLAN.md` |
| Rendered visuals (SVG, Mermaid and HTML fences) | `36_RENDERED_VISUALS_PLAN.md` |
| Code completion in code blocks, variable index | `37_CODE_COMPLETION_PLAN.md` |
| Agent plugin (separate repo: MCP, skills, hook for Claude, OpenAI, Antigravity) | `38_AGENT_PLUGIN_PLAN.md` |
| Media folders shared with people (roles, join links), HEIC photos | `39_SHARED_MEDIA_FOLDERS_PLAN.md` |

Standing contracts: `CSS_CONTRACT.md` (styling document content),
`DEN_EMBED_BRIDGE.md` (the Den embed bridge).

---

## 3. Verification

Run the relevant subset before calling work done:

```bash
npx tsc --noEmit    # types
npm run lint        # eslint (see the baseline below)
npm test            # vitest (~1,200 tests)
npm run test:e2e    # Playwright, for editor/workspace/board UI changes; needs the dev stack (§5)
npm run build       # REQUIRED before every push, with the dev server stopped
```

- **Lint baseline.** As of 2026-12-06 `npm run lint` reports 23 problems
  (15 errors, 8 warnings), all pre-existing, in files such as
  `components/markdown/MarkdownEditor.tsx`, `KeybindingsProvider.tsx` and
  `extensions/stickers/StickerLayer.tsx`. Compare counts before and after your
  change (`git stash; npm run lint | tail -1; git stash pop`), or lint just the
  files you touched with `npx eslint <files>`.
- **Always build before pushing.** Some errors only `next build` catches: on
  2026-11-30 a route handler importing `react-dom/server` passed tsc, lint,
  tests and dev, then failed the production deploy. Route files may export only
  Next's own fields (`GET`, `runtime`, ...), not helpers.
- **Never run `npm run build` while `next dev` is running.** They share
  `.next/`; a build under a live dev server makes every document 404. Stop the
  dev stack first (§5). If it happens anyway: stop dev, delete `.next`, restart.

---

## 4. Shipping: commit, push, watch the deploy

There is one developer, and work is committed directly on `master`. A push to
`master` that touches a path listed in `.github/workflows/deploy.yml` (app
code, `scripts/`, `runner/`, Docker files, `package*.json`, ...) deploys to
production on the mini-PC; a docs-only push deploys nothing.

1. **Commit and push only when the user asks**, because a push is a
   production deploy.
2. Before pushing: `npm run build` passes (dev stopped), docs are updated, and
   you are rebased on `origin/master` (`git pull --rebase`; in changelog
   conflicts keep both rows). Commit subjects are short and imperative
   ("Fix …", "Add …", "Polish …"), and the body says why.
3. **Right after `git push`, start `bash scripts/watch-deploy.sh` as a
   background task and carry on with the next piece of work.** A deploy takes
   about 2-3 minutes; do not block on it, poll it or sleep. The script finds the
   run for `HEAD`, waits for it, and exits with:
   - `0`: deployed. It prints the health line and the runner line; tell the
     user it is live.
   - `1`: failed. It prints the failed step's log tail. A failed build leaves
     the previous version serving. Tell the user, fix the cause, run
     `npm run build`, push, and watch again.
   - `2`: no deploy run appeared, which is expected after a docs-only push.
   - `3`: the run's result could not be read (GitHub unreachable, or the run
     never finished). Not a verdict: check with `gh run view <id>` and the
     health endpoint before telling the user anything.
4. Deploys are serialized (`concurrency: vault-prod`); a second push queues
   behind the first, and the script waits for its own commit's run.

Production runs `scripts/deploy.sh` (migrations, images, health checks, the
code runner); details in `docs/reference/deployment.md`.

---

## 5. The local dev environment

The development machine is the user's Windows laptop (32 GB). It runs other
projects too (e.g. a Vite dev server on port 5180), so anything you start must
be scoped to this repo.

- **Start the dev stack whenever the work needs a browser**; there is no need
  to ask first (the user lifted that rule on 2026-12-07: the runaway that once
  froze the laptop is fixed and the watchdog guards against it). Stop it when
  you are done. When a browser is not needed, verify with tsc, lint and tests
  instead.
- **Start** the stack as background tasks, always together:
  `npm run dev`, `npm run collab` (collaboration; the e2e suite needs it), and
  `powershell -NoProfile -File scripts/dev-watchdog.ps1`. Postgres is the
  `vault-postgres` container from `docker-compose.yml`.
- **Stop** it with `powershell -NoProfile -File scripts/dev-stop.ps1`.
  Stopping the background shell does not stop Next on Windows. Never kill
  processes by generic patterns (`run dev`, `npm-cli`, all `node.exe`).
- **Runaway or `Can't resolve './styles/tokens.css'`**: the `.next/dev`
  Turbopack cache has bloated or been corrupted (it once spawned ~1,600
  workers and froze the laptop). Stop the stack and delete `.next/dev`; it
  regenerates. A healthy dev server is about 4 node processes. The watchdog
  kills only the dev server's own tree when that passes 40, so parallel test
  runs are safe; **after any watchdog kill, delete `.next/dev` before
  restarting**, or the corrupt cache makes the next start panic and burst
  workers again within seconds.
- **Several agents at once**: one agent owns the dev stack (starts and stops
  it); the others only use it. Nobody runs `npm run build` while it is up.
- **Agents that need their own code in a browser** (2026-12-11, four at once):
  give each a worktree outside `C:\Things\vault` (that path is matched as a
  prefix), its own ports and its own database copy (`createdb` plus a restored
  `pg_dump` of `vault`). Pass them as env overrides (`DATABASE_URL`,
  `NEXTAUTH_URL`, `AUTH_URL`, `NEXT_PUBLIC_COLLAB_URL`, `COLLAB_PORT`) to Next
  and collab, and the same `DATABASE_URL` to Playwright: the e2e fixtures seed
  through it, falling back to `.env.local`, i.e. the shared `vault`. Add
  `DATABASE_POOL_MAX=2`, or several dev servers exhaust Postgres's 100
  connections. Turbopack refuses a `node_modules` junction (use `npm ci`, or
  `next dev --webpack`). `dev-stop.ps1` kills every `collab-server.mjs` on the
  machine, so stop extra stacks by PID, and give each extra watchdog its own
  `-Log` file (they share one in `%TEMP%`; the second dies on the lock).
  Direct uploads from another port need the local bucket's CORS origin:
  `NEXTAUTH_URL=http://localhost:<port> node scripts/dev-storage.mjs`, and the
  same with 3000 afterwards (it allows one origin). Port
  1337 is taken (Razer).
- **Removing a git worktree** that ran Next: delete its `.next` (and any
  `node_modules` junction) with `cmd /c rmdir /s /q` first, which removes
  links without following them. Turbopack links packages such as `sharp` and
  `react-dom` into `.next/node_modules`; on 2026-12-09 `git worktree remove`
  followed those links and emptied the packages in the main checkout
  (restored with `npm ci`).
- **Keep the first compile light.** Never import a library's dynamic map of
  every module (e.g. `lucide-react/dynamic`, ~2,000 chunks); it pushed the
  first compile of a document route to 12.5 GB.
- **Browse at `http://localhost:3000`**, not `127.0.0.1`: under `next dev`
  the latter serves HTML that never hydrates.
- **Signing in locally**: dev login (`server/dev-auth.ts`) works outside
  production; the e2e suite uses it (`e2e/support/global-setup.ts`). A dev
  login **deletes that user's other sessions**, so signing in as the dev owner
  anywhere (a browser, the desktop shell) while the e2e suite runs logs the
  suite out and every remaining spec times out on the login page.
- **Storage is local, always.** `.env.local` points at the `storage` service
  in `docker-compose.yml` (S3-compatible SeaweedFS on `localhost:8333`;
  `node scripts/dev-storage.mjs` creates the bucket). Never put production
  credentials (R2, database, OAuth) on this machine or into an agent's
  environment, and never point any local process at production storage. On
  2026-12-02 a production build run here with the production R2 credentials
  let its scheduled cleanup delete every file in the live bucket.
- **Production builds run here only to measure**, and only against local
  storage with `ASSET_MAINTENANCE` unset; a production server starts
  background jobs (`instrumentation.ts`). When briefing an agent to run one,
  say so explicitly.
- **Before `npm run db:migrate`** back up the local database, which may lag
  behind migrations:
  `docker exec vault-postgres pg_dump -U vault vault > backups/local_$(date +%Y%m%d_%H%M%S).sql`
  (`backups/` is gitignored).
- **Scratch data**: delete anything you create while testing. The e2e
  `seedDoc` fixture cleans up after itself.

---

## 6. Keeping the docs honest

A meaningful change is not done until the docs match it. Each fact has one
home, so a unit of work is recorded once:

- **`docs/STATUS.md`** is a snapshot of state. Overwrite lines; never append
  history. Keep it under 120 lines.
- **`docs/DECISIONS.md`** is append-only, at most three sentences per row.
  Longer reasoning goes in a plan and the row links to it. To reverse a
  decision, add a row that names the old one.
- **`docs/reference/<area>.md`** describes how one part works now: schema,
  env vars, auth and session behavior, permission helpers, server actions,
  API routes, deployment services, invariants. Edit only the file your change
  touched. When a file passes about 300 lines, split it by topic and update
  the map in §2.
- **Plans** (`docs/NN_NAME_PLAN.md`, next free number) are for work longer than
  one session: a State line under the title, the goal, decisions, and an
  "Open steps" table at the end. That table is the only place step progress
  is recorded. Finished plans stay where they are, because code comments cite
  their paths; set the State line to "Done" and empty the table.
- **History is git.** There is no changelog and no progress tracker. Never
  add to `docs/archive/`.

### Before you report done

Skip this for questions, exploration, reverted work and cosmetic edits.
Otherwise, in the same change (the `update-docs` skill is this list with
more detail):

1. `docs/STATUS.md`: fix every line your work made wrong.
2. `docs/DECISIONS.md`: one row for each decision the user made or agreed to.
3. The `docs/reference/` file for any behavior you changed. The plan's "Open
   steps" table, and the plan itself if you departed from it.
4. New work that will take more than one session: create the plan, an In
   flight row in STATUS and a row in §2's plan map.
5. The hub `.kb/projects/Vault` in the user's vault, through the Vault MCP
   tools, when status, focus, a decision, a live URL or something waiting on
   the user changed. Edit the line, add its source and date, set `updated:`.
   If you cannot reach the Vault tools, say so.
6. End your summary with `Docs: <files you updated>` or
   `Docs: none (<reason>)`.

Use absolute dates, never "recently".

---

## 7. Rules that always apply

### Ask first

Ask the user before: changing auth; anything that widens who can see data;
adding a dependency or a service; and work that is in neither
`docs/STATUS.md` nor a plan.

### Security

For every operation on documents, assets or other private data:

- Authenticate and authorize server-side, through the existing permission
  helpers. Never add an ad-hoc permission check where a helper exists.
- Validate inputs (zod for server action inputs). Never trust IDs or roles from
  the client, and never rely on frontend-only checks.
- Return `404` for inaccessible private resources so their existence does not
  leak.
- Never commit secrets.

A code path that reads or writes private data without a permission check is a
bug.

### Schema changes

Update the Drizzle schema, generate the migration (`npm run db:generate`), and
document it in `docs/reference/database.md` (and `docs/03_DATA_MODEL.md` if
the design changed). No undocumented schema changes.

### Auth and permissions

Keep `session.user.id` stable and the permission helpers the single source of
truth. Check both owner and collaborator cases, and note how you tested in
`docs/reference/testing.md`.

### Deployment changes

Record exact service names, ports, env vars, migration and backup commands, and
production-only caveats in `docs/reference/deployment.md`.

### Architecture

```txt
app/                  Next.js routes (pages, route handlers)
components/           UI; components/markdown/ is the CodeMirror editor (Live mode, boards)
extensions/           One folder per extension, through the extension SDK
db/                   Drizzle schema, migrations, client
lib/                  Shared, mostly pure helpers (unit-testable)
server/               Server-side domain logic and permission-checked data access
scripts/              Deploy, backup, collab server, dev tooling
runner/               The sandboxed code-execution worker and images
e2e/                  Playwright suite
docs/                 STATUS, DECISIONS, reference/ (how it works), plans, archive/
```

Keep business logic out of UI components when it belongs in `server/` or
`lib/`. Core code must not name a specific extension.

---

## 8. Skills

`.agents/SKILLS.md` indexes the repo's skills: markdown procedures for
recurring work (doc upkeep, extensions, shadcn/ui, frontend design, GitHub
Actions).

- Claude Code surfaces `update-docs` and `create-extension` as skills (entry
  points in `.claude/skills/`). For every other row, and for every agent
  without a skill loader (Codex included), open the matching `SKILL.md` from
  the index yourself.
- Read only the rows that match; irrelevant skills waste context.
- Skill instructions outrank your default approach, never this file or the
  user.

---

## 9. Implementation style

- **Boring, reliable code** on the existing stack: Next.js App Router,
  TypeScript, PostgreSQL + Drizzle, Auth.js, CodeMirror 6 + Yjs/Hocuspocus,
  Tailwind v4 + shadcn/ui, Docker Compose. Do not add a new service or major
  dependency unless the work clearly needs it.
- **Strong typing**: explicit unions for roles and states, typed database
  helpers; no `any`, no unchecked JSON, no stringly typed role checks.
- **Errors**: clear internally, generic to the client, and never leaking
  whether a private resource exists.
- **UI**: clean and calm, in the spirit of Notion, Linear and GitHub; good empty
  states, visible save status, and phones always considered.
- **Good output** is a working change with minimal unrelated edits, honest docs,
  a clear summary and a clear next step. Bad output adds a large unfinished
  feature, touches auth casually, leaves docs stale, breaks deployment
  assumptions or exposes private data.

# Vault Agent Guide

> The operating contract for **every** coding agent in this repo: Codex, Claude
> Code, or anything else. Codex loads it automatically; Claude Code reaches it
> through `CLAUDE.md`, which only points here. Keep agent-facing rules in this
> file, not in vendor-specific files or private agent memory, so every agent
> sees the same rules.

**Vault** is a self-hosted collaborative Markdown document platform (Next.js),
live at `https://vault.ems-place.com`, built by one developer for real use and
as a portfolio piece. It is not Obsidian and not a generic "vault" app. Treat it
as a production app: every push to `master` deploys.

---

## 0. Start here

Read, in this order, before any non-trivial answer or edit:

1. **This file.**
2. **`docs/project-knowledge.md`**, the map of what exists right now (schema,
   auth, permission helpers, file map, invariants). It is ~230 KB: **never read
   it whole.** Read §1 (status), §18 (what not to break) and the numbered
   section for your area; find anything else with search. When it disagrees
   with a plan doc or your memory, it wins; when it disagrees with the code,
   the code wins and you fix the doc.
3. **The plan doc for your area** (map in §2).
4. **`.agents/SKILLS.md`**: if a row matches the task, read that skill first.

History lives in `docs/CHANGELOG.md` (one row per unit of work, oldest first).
Read only its last few rows. Do not implement from memory or assumptions;
confirm specifics in the code.

---

## 1. The loop for a unit of work

1. Read as above; load any matching skill.
2. Inspect the current code and compare it with the docs.
3. Implement the smallest useful slice. Keep the app runnable after every
   meaningful change; no half-finished files across unrelated features.
4. Verify (§3).
5. Make the docs honest again with the `update-docs` skill (§6).
6. Summarize what changed and what remains.
7. When the user asks to ship, commit, push and watch the deploy (§4).

---

## 2. Doc map

Paths are relative to `docs/`.

| Task | Read first |
|---|---|
| Current codebase reality | `project-knowledge.md` |
| What to work on next | `project-knowledge.md` §19, `01_PROGRESS_TRACKER.md` |
| Infra/deployment | `project-knowledge.md` §14, `02_ARCHITECTURE.md`, `06_DEPLOYMENT.md` |
| Database/schema | `03_DATA_MODEL.md`, `project-knowledge.md` §5 |
| Auth/access control | `04_AUTH_AND_PERMISSIONS.md`, `project-knowledge.md` §6-7 |
| Editor/collaboration | `05_EDITOR_AND_COLLAB.md`, `project-knowledge.md` §9-10 |
| README/resume/portfolio polish | `08_RESUME_NOTES.md` |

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

- **Lint baseline.** As of 2026-12-01 `npm run lint` reports 25 problems
  (17 errors, 8 warnings), all pre-existing, in files such as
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
4. Deploys are serialized (`concurrency: vault-prod`); a second push queues
   behind the first, and the script waits for its own commit's run.

Production runs `scripts/deploy.sh` (migrations, images, health checks, the
code runner); details in `project-knowledge.md` §14.

---

## 5. The local dev environment

The development machine is the user's Windows laptop (32 GB). It runs other
projects too (e.g. a Vite dev server on port 5180), so anything you start must
be scoped to this repo.

- **Ask before starting `npm run dev`** or any other long-running process.
  When a browser is not needed, verify with tsc, lint and tests instead.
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

A meaningful change is not done until the docs match it. The `update-docs`
skill is the procedure; in short:

- Append one row to **`docs/CHANGELOG.md`** per unit of work.
- Update the **`docs/project-knowledge.md`** sections you changed: file
  structure, schema, env vars, auth/session behavior, permission helpers,
  server actions, API routes, deployment services, known bugs (§16), decisions
  (§17), invariants (§18), next tasks (§19). Keep it factual and current, not a
  dumping ground.
- Tick or add rows in **`docs/01_PROGRESS_TRACKER.md`**: `[ ]` not started,
  `[~]` in progress (use it for partial work), `[x]` done, `[!]` blocked.
- If the implementation departs from a plan, update the plan.
- If the project's status, focus or a decision changed, update its hub note
  in the user's knowledge base (`.kb/projects/Vault` in their vault, over the
  Vault MCP tools; plan `docs/30_AGENT_KNOWLEDGE_BASE_PLAN.md`).

Skip all of it for questions, exploration, reverted work and cosmetic edits.

---

## 7. Rules that always apply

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
document it in `docs/03_DATA_MODEL.md` (if the design changed) and
`project-knowledge.md` §5. No undocumented schema changes.

### Auth and permissions

Keep `session.user.id` stable and the permission helpers the single source of
truth. Check both owner and collaborator cases, and note how you tested in
`project-knowledge.md`.

### Deployment changes

Record exact service names, ports, env vars, migration and backup commands, and
production-only caveats in `project-knowledge.md` §14.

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
docs/                 Plans, project knowledge, changelog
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

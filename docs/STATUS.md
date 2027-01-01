# Vault status

A snapshot of where the project is. Overwrite lines as they change; never
append history here (history is `git log`). Keep it under 120 lines.
Last updated: 2027-01-01.

## What exists

Vault is live at `https://vault.ems-place.com`. A push to `master` that touches
app code deploys automatically (`AGENTS.md` §4).

Markdown documents edited in CodeMirror 6 (Read / Live / Source) with
Yjs/Hocuspocus collaboration; GitHub and Google sign-in (Auth.js); server-side
permission helpers; direct, link and public sharing; friends; admin moderation
and official docs; a `/workspace` shell with tabs and panels; a media library
on private-by-default R2 assets with folders, a Bin and share links; an
extension SDK (`extensions/`: calendar, stickers, dictionary, calc, tasks, kitchen, mermaid);
tasks, an agenda and Markdown boards; code blocks run in a gVisor sandbox; an
MCP server with its own OAuth server, a knowledge-base tool (`get_context`) and CSS snippet tools;
the Den embed bridge; user CSS snippets; a PWA shell; a Windows desktop app;
live updates across tabs and users.

How each part works: the area docs in `docs/reference/` (map in `AGENTS.md` §2).

## In flight

Every plan with work left has an "Open steps" table at its end; that table is
the only record of its progress. Plans not listed here are done (each plan's
first lines say so).

| Area | Plan | State |
|---|---|---|
| Folder templates and macros | `31_FOLDER_TEMPLATES_PLAN.md` | Shipped 2026-12-06 (slices 1-4) after a green first Playwright pass: a `.template` document per folder (dialog, link-create, MCP `create_document`), shared folders included, macros with `{{cursor}}`, skeleton thumbnails, dot documents hidden. Shipped with it: one folder picker (mini tree with fuzzy search) at every place a folder is chosen. Macro autocomplete after `{{` shipped 2026-12-07 (Playwright green). Left: the rest of the browser check (plan rows 5, 6) |
| Kitchen (pantry, recipes, meal ideas) | `32_KITCHEN_PLAN.md` | All slices shipped: 0–2, 5, 6 on 2026-12-07/08; the rest on 2026-12-09 (`3dcb7c7`, `6b8f793`): the Food dashboard blocks and `/food dashboard`, paste import and "Insert pantry" around a selected list, the pantry editing in Read mode, the waste log, expiries on the Tasks agenda (agenda loaders now get settings and read-only documents), the MCP instructions line, the user guide, a phone spec. The user's Ems and Dans documents were converted to pantries and every recipe got an ingredient card the same day. Shipped after: `cookWith` for "what can I make with X?" (the agent picks the kitchen) and better ingredient matching. Shipped 2026-12-09 (`932e2f1`): `saveRecipe` (slice 11). Left: real chats for both |
| Kitchen polish (second pass) | `33_KITCHEN_POLISH_PLAN.md` | Shipped 2026-12-11, all 9 steps (merged with the overnight editor work): phone layout fixes, a host toast and dock slot for extensions, one-line pantry rows with dates only for things that go off, an add-or-find dock that tops up, an item sheet that edits everything, a To buy list with saved ticks, a quieter recipe card, compact Food page blocks. Whole unit and Playwright suites and the build green. Left: a check on the user's phone (keyboard, wake lock, timer alarm) |
| Agent knowledge base (`.kb`) | `30_AGENT_KNOWLEDGE_BASE_PLAN.md` | Built and deployed 2026-12-06. Left: confirm in real chats that agents call `get_context` and write back unprompted |
| Performance and resource usage | `25_PERFORMANCE_AND_RESOURCE_USAGE_PLAN.md` | First pass done; tab and navigation pass measured 2026-12-02. Slice 0 baseline not run; slices 1, 5, 6, 7 partly done; slice 4 not started |
| Code blocks and execution | `22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` | Slices 1-5 run in production under gVisor. Slice 6 left |
| Tasks, agenda, inbox | `24_TASKS_AND_AGENDA_PLAN.md` | Code complete; slice 7 and four follow-ups await a signed-in browser check |
| Dictionary | `20_DICTIONARY_EXTENSION_PLAN.md` | Implemented; a verification pass is partly done |
| Definition authoring and previews | `21_DEFINITION_AUTHORING_AND_PREVIEWS_PLAN.md` | Proposed, not started |
| Media library, folders, Bin, share links | `26_MEDIA_LIBRARY_AND_FOLDERS_PLAN.md` | All slices deployed. Left: Playwright media specs |
| Shared media folders, HEIC photos | `39_SHARED_MEDIA_FOLDERS_PLAN.md` | Built 2027-01-01: viewers and editors, invitation links, a "Shared with me" tree. Deployed 2027-01-01 (`f576e08`). Left: upload one HEIC photo on production to check the server's ffmpeg |
| Settings and extension browser | `13_SETTINGS_AND_EXTENSION_BROWSER_PLAN.md` | Built. Redesigned and checked in a signed-in browser, shipped 2026-12-16 |
| Metadata, tags, search | `14_METADATA_TAGS_SEARCH_PLAN.md` | Built. Left: click through folder default tags in a running app |
| Live block architecture | `35_LIVE_BLOCK_ARCHITECTURE_PLAN.md` | Proposed 2026-12-11: Live builds Read's block structure with CodeMirror block wrappers, and a five-line CodeMirror patch makes margins measure correctly (spike: clicks exact with it, up to 4 lines low without). Steps 1 (the patch, click spec) and 2 (wrappers for headings, paragraphs, quotes; one stylesheet) deployed 2026-12-12 (`09412bb`); that build misplaced every click in documents with frontmatter, fixed 2026-12-13 (guard in the patch, spec case). Step 3 (lists as nested blocks with Read's markers, blank lines closed up) deployed 2026-12-13 (`64f0f1f`); it also fixed production doubling the first letter of a new paragraph typed on a phone keyboard. Follow-up fixes deployed 2026-12-14: close at most one blank line per run, keep leading/extra blank lines open, guard hidden frontmatter from cursor/delete, fix checkbox caret/space swallowing, and make Read-mode checkboxes non-clickable. Next: step 4, inline marks |
| Rendered visuals (SVG, Mermaid, HTML fences) | `36_RENDERED_VISUALS_PLAN.md` | `svg` and script-free `html render` fences, the guide and `get_visual_guide` deployed 2026-12-14 (`4a3a787`). Shipped the same day: Mermaid (an extension, run in an isolated frame) and HTML with a script (runs by itself in own documents, on a click elsewhere). Also shipped 2026-12-14: drawings in Live list items and quotes, Insert and `/svg` `/html` starters, a Mermaid parse check on agent writes. Left: a real phone and the desktop app (6c) |
| Code completion in code blocks | `37_CODE_COMPLETION_PLAN.md` | Steps 1-3 and the pinned code toolbar shipped 2026-12-14 (`30dd6ac`), and the same day the other languages, standard libraries with automatic imports, and TypeScript after a dot (steps 4-6). Left: step 7, a review after some weeks |
| Agent plugin (Claude, OpenAI, Antigravity) | `38_AGENT_PLUGIN_PLAN.md` | Public since 2026-12-17: `github.com/Emre-Bozkurt-xyz/vault-plugin`, installs as `vault@ems-place`. The `write-notes` skill is written and measured. MCP server changes live (`e4cfb87`); a second round found by the evals (create by `path`, unknown arguments refused, link warnings, due-date syntax in the instructions) is live too (`170bfef`). Next: eval cases for the tour |
| Snippet authoring | `34_SNIPPET_AUTHORING_PLAN.md` | Slices 1-5 deployed 2026-12-11 (`1a1dd7b`) (`:scope` root, `:theme()`, Live paragraph class, Read-only notes, guide), with the fix for Live clicks landing low under snippet margins. Left: slice 6, letting agents see the result (a new service, needs a go-ahead) |
| MCP integration | `15_MCP_INTEGRATION_PLAN.md` | Phases 1-4 implemented. Endpoint moved from `/api/mcp/mcp` to `/api/mcp` 2026-12-14; clients must reconnect. Snippet tools (list, read, create, update, attach; no delete) deployed 2026-12-11 (`9b5dd29`); not yet tried from a real client. Open item: read-while-hot |
| Den embed bridge | `DEN_EMBED_BRIDGE.md` | Implemented; never run against a real Den client. An admin page for services is deferred |
| Markdown backbone, workspace UI | `09_MARKDOWN_PIVOT_PLAN.md`, `10_WORKSPACE_UI_REVAMP_PLAN.md` | Plan 10 done 2026-12-17: landing page, login, workspace shell, new tab, editor and every workspace route share one look. Left: review whether the Live preview layer in plan 09 is still open |

## Next

In rough order. The first three are the current priorities.

0. Folder templates and the folder picker: finish the click-through in plan 31
   row 5 (phones, shared folders, the Tasks filter, MCP from a real client).
1. Knowledge base: re-test in fresh claude.ai and Claude Code sessions that an
   agent calls `get_context` first and writes a stated preference back.
2. Code blocks slice 6: the two-worker scheduling test and the user guides.
3. Performance: run the slice 0 baseline (plan 25 §4) on a representative
   corpus before more tuning, then plan §7, starting with the document page's
   server-side body reads for headings and anchors.
4. Tasks and agenda: authenticated browser regression, then the deferred
   features (assignment on shared documents, start dates and ranges, reminders,
   Calendar-event migration).
5. Media library: Playwright media specs.
6. Folder default tags: click through in a running app (set tags in Folder
   settings, check locked chips in a descendant's Properties, then a folder
   move, a drag between folders and a folder delete). The helpers are tested
   against Postgres; the four server actions wrapping them are not.
7. Definitions: review the UX proposed in plan 21, then its visual-repair slice.
8. Tests: source reveal and drag selection for Live block widgets; asset
   privacy (owner, collaborator, public asset, private asset embedded in a
   public document, deleted asset).
9. User guide for stickers, once its UX has been verified.
10. Later: standalone asset embeds in the Live block registry; richer gallery filters.

## Waiting on Emre

- Agent plugin: sign in to Vault once from each app with the plugin installed.
- Desktop app: try the installer, and test a real update with 0.1.1. The
  updater's private key lives outside the repo
  (`~/.tauri/vault-desktop-updater.key`) and in the `TAURI_SIGNING_PRIVATE_KEY`
  repo secret; losing it means installed apps can no longer be updated.
- Server: remove the dead `CODE_EXECUTION_USER_IDS` line from
  `.env.production` if it is still there.
- Den embed bridge: needs a real Den client to test against.
- CodeMirror fix upstream: CodeMirror moved to `code.haverbeke.berlin`; submitting the ready patch (plan 35 step 1) needs an account there.
- Kitchen: try the second pass on the phone (the keyboard over the add bar and a sheet's field, cook mode keeping the screen awake, the timer alarm).
- PWA: install it on a physical iPhone and an Android phone and check the
  standalone look and the safe areas. Build, head tags and manifest are
  verified; no real device has been tried.
- Docs layout (2026-12-06, "New project setup" pattern): say if it should change.
- `Vault TODO` (his note): every item shipped 2026-12-11 (lists, toolbar, Ctrl+K,
  `read_asset`); try them on real documents. `Known Bugs` waits.

## Known issues

Open items only, one line each; older write-ups: `docs/archive/known-issues-before-2026-12-06.md`.

- Strict CSP cannot be enforced yet: statically prerendered pages (`/privacy`,
  `/terms`) cannot carry a per-request nonce. The policy is report-only.
- `MarkdownDocument` heading ids are not idempotent across renders: a development-only hydration warning.
- Embed bridge rendered snapshot (`GET /api/embed/documents/:id/rendered`):
  private asset images do not load for cross-origin viewers, and calendar
  state and sticker overlays are omitted (deliberate).
- Calc: a drag selection across an inline `:calc[…]` reveals its source mid-drag.
- Dev sign-in deletes the dev user's other sessions (affects manual dev logins;
  Playwright now uses per-worker DB users, `docs/reference/testing.md`).
- HTML paste: a block pasted inside a list item or quote loses the indent or
  `> ` prefix; adjacent lists merge; footnotes and image sizes are not kept.
- Code highlighting's 128 KiB budget is per rendered segment, not per document.
- Code runner timings assume the Minecraft server is stopped; contention is unmeasured.
- MCP: `read_document` loads the whole readable snapshot to compute backlinks; needs a link index if a vault grows large.
- Lint: 22 pre-existing problems (14 errors, 8 warnings) as of 2026-12-11.

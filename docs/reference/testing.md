# Testing and verification

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §15
> ("Testing / Verification"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

Current test setup:

```txt
npm test           vitest unit tests (+ real-Postgres suites behind TEST_DATABASE_URL)
npm run test:e2e   Playwright browser suite (e2e/), against the running local stack
```

The browser suite (`playwright.config.ts`, `e2e/`, added 2026-11-30) needs
`npm run dev`, `npm run collab` and the Postgres container, with dev login on
(the default outside production). `e2e/support/global-setup.ts` signs in as
the dev owner once (session in `e2e/.auth/`, gitignored); the `seedDoc`
fixture writes documents titled "E2E …" straight into the local database and
deletes them after each test. One worker; a `desktop` project (1440×900) and
a `phone` project (`*.phone.spec.ts`, Pixel 7, touch). Specs: Live-mode links
(caret, Backspace/Delete, Shift-select; following them, 2026-12-07: a click
opens a link in a line, heading, list, task, quote, table, callout, embed and
HTML preview, web links and Ctrl/middle-click open a new tab, the caret stays
put, Alt+click and a drag do not follow, a link shown as source is text, a
link to nothing creates the document, the preview card opens only with
Ctrl held, and a web card stays open when its picture loads and it moves to
the link's other side; selections around a link: a drag from a link's end to
the next line then Backspace keeps the link, typing over part of a label keeps
it a link, deleting a whole label removes it, typing over a whole label
renames it, Ctrl+Backspace after a link removes the label's last word, then
empties it, Backspace inside `[](url)` removes it whole, and a label deleted
letter by letter stays an empty slot to retype; finishing links, 2026-12-08:
a typed closing `)`, an accepted `[[` completion and a URL pasted over words
render at once, and the link panel links words to an address, finds a
document by title and edits a link; `live-links.phone.spec.ts`: a tap opens a link in a line and in a
table, a tap beside it selects the table), block handle and slash menu, rendered
table/callout clicks, typing and phone-keyboard composition, tab scroll/caret
memory, early typing across the collab swap, and the board (quick add, filter,
keys, rename, collapse, subtasks, sheet; phone filter/quick add/subtasks), and
the formatting toolbar (`toolbar.spec.ts`, 2026-12-11: one row with no
overflow at 1440, 768, 390 and 320 px; Text > Heading 2 styles the caret's
line, the trigger follows the caret and focus returns to the editor; arrow
keys, Enter/End and Escape; an extension's item in the Insert menu). Not
in CI: it needs the stack. The collab reconnect after token expiry is checked
by hand (shorten `defaultTtlSeconds`, restart `npm run collab`).

Manual checks:

| Area | Check | Status | Date |
|---|---|---|---|
| Build | `npm run build` succeeds | Passed | 2026-05-26 |
| Lint | `npm run lint` succeeds | Passed | 2026-05-26 |
| Health | `/api/health` returns OK with database `ok` | Passed | 2026-05-26 |
| Auth | Logged-out `/dashboard` redirects to `/login` | Passed | 2026-05-26 |
| Auth | `/api/auth/providers` returns GitHub provider | Passed | 2026-05-26 |
| Auth | GitHub login works with real OAuth credentials | Not tested |  |
| Documents | Document tables migrated locally | Passed | 2026-05-26 |
| Documents | Create/edit/save/reopen document through browser | Passed | 2026-05-26 |
| Permissions | Logged-out dashboard blocked | Passed | 2026-05-26 |
| Permissions | Unauthorized user blocked from another private doc | Passed | 2026-05-26 |
| Public notes | Public slug works logged out | Passed | 2026-05-26 |
| Public notes | Unknown public slug returns 404 | Passed | 2026-05-26 |
| Public notes | Public badge/copy-link UI builds | Passed | 2026-05-26 |
| Public notes | Dashboard public tab uses global published-document query | Passed | 2026-06-02 |
| Friends | Friend tables migrated locally | Passed | 2026-05-26 |
| Friends | Logged-out `/dashboard/friends` redirects to `/login` | Passed | 2026-05-26 |
| Dashboard | Sidebar items are real anchors/routes, not noop labels | Passed | 2026-05-26 |
| Settings | `/dashboard/settings` loads for signed-in user | Passed | 2026-05-26 |
| Deployment | `docker compose -f docker-compose.production.yml config` validates with placeholder `POSTGRES_PASSWORD` | Passed | 2026-05-26 |
| Deployment | `docker build --target runner -t vault:test .` succeeds | Passed | 2026-05-26 |
| Backups | `scripts/backup-db.ps1` creates a local Postgres dump | Passed | 2026-05-26 |
| Editor | Autosave implementation builds and lints | Passed | 2026-05-31 |
| Deployment | Production domain loads | Passed, user-reported | 2026-05-31 |
| Deployment | GitHub Actions deploy workflow runs on server | Passed, user-reported | 2026-05-31 |
| Deployment | Postgres persists across redeploy | Passed, user-reported | 2026-05-31 |
| Auth | Production GitHub OAuth works | Passed, user-reported | 2026-05-31 |
| Auth | Google login provider renders/builds | Passed | 2026-06-02 |
| Auth | Connected-account Settings UI builds | Passed | 2026-06-02 |
| Documents | Production document create/edit works | Passed, user-reported | 2026-05-31 |
| Collaboration | `npm run build` succeeds with collaboration code | Passed | 2026-05-31 |
| Collaboration | `npm run lint` succeeds with collaboration code | Passed | 2026-05-31 |
| Collaboration | `node --check scripts/collab-server.mjs` succeeds | Passed | 2026-05-31 |
| Collaboration | `node scripts/collab-server.mjs` starts locally with env values | Passed | 2026-05-31 |
| Collaboration | Two-browser/two-user live editing | Passed, user-reported | 2026-06-04 |
| Markdown pivot | `documents.markdown` migration applied locally | Passed | 2026-06-01 |
| Markdown pivot | `npm run lint` succeeds with Markdown editor/renderer | Passed | 2026-06-01 |
| Markdown pivot | `npm run build` succeeds with Markdown editor/renderer | Passed | 2026-06-01 |
| Markdown pivot | Browser check for create/edit/reopen/source/split/preview | Passed, user-reported | 2026-06-04 |
| Mobile UI | `npm run lint` and `npm run build` succeed after mobile editor layout pass | Passed | 2026-06-01 |
| Mobile UI | `npm run lint` and `npm run build` succeed after edge-to-edge editor/gutter pass | Passed | 2026-06-02 |
| Profile | `users.profile_completed_at` migration applied locally | Passed | 2026-06-01 |
| Profile | Settings username/nickname update builds and lints | Passed | 2026-06-01 |
| Markdown collaboration | `node --check scripts/collab-server.mjs` succeeds after Y.Text migration | Passed | 2026-06-01 |
| Markdown collaboration | `npm run build` succeeds with CodeMirror/Yjs binding | Passed | 2026-06-01 |
| Markdown collaboration | Two-browser owner/editor live Markdown editing | Passed, user-reported | 2026-06-04 |
| Legacy cleanup | `npm run db:migrate` applies `0005_high_captain_midlands.sql` locally | Passed | 2026-06-04 |
| Document history | `npm run db:migrate` applies `0006_chilly_quasimodo.sql` locally | Passed | 2026-06-04 |
| Admin/docs schema | `npm run db:generate` creates `0007_special_morbius.sql` | Passed | 2026-06-06 |
| Admin/docs implementation | `npm run lint` succeeds | Passed | 2026-06-06 |
| Admin/docs implementation | `npm run build` succeeds | Passed | 2026-06-06 |
| Official docs metadata | `npm run db:generate` creates `0008_overrated_radioactive_man.sql` | Passed | 2026-06-06 |
| Official docs layout | `npm run lint` succeeds | Passed | 2026-06-06 |
| Official docs layout | `npm run build` succeeds | Passed | 2026-06-06 |
| Hybrid official docs | `npm run lint` succeeds after repo-doc merge and terms route | Passed | 2026-06-06 |
| Hybrid official docs | `npm run build` succeeds after repo-doc merge and terms route | Passed | 2026-06-06 |
| Workspace utility conversion | `npm run lint` succeeds after settings/friends/admin/gallery workspace conversion | Passed | 2026-06-14 |
| Workspace utility conversion | `npm run build` succeeds after settings/friends/admin/gallery workspace conversion | Passed | 2026-06-14 |
| Workspace search/gallery panels | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after real side-panel search/gallery tools | Passed | 2026-06-15 |
| Workspace search/gallery panels | Playwright smoke test signs in locally and verifies `/workspace`, `/docs`, and `/gallery` render inside workspace chrome | Passed | 2026-06-15 |
| Workspace scroll domains | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after viewport-bound shell layout changes | Passed | 2026-06-15 |
| Workspace scroll domains | Playwright smoke test on `/docs/[docId]` confirms body scroll height equals viewport height and center `main` owns vertical scrolling | Passed | 2026-06-15 |
| Workspace gallery preview grid | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after gallery preview-card conversion | Passed | 2026-06-15 |
| Workspace gallery preview grid | Playwright smoke test on `/gallery` confirms helper text is gone and rendered preview cards are present | Passed | 2026-06-15 |
| Workspace raw new tab | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after converting `/workspace` to greeting/search/recent surface | Passed | 2026-06-15 |
| Workspace raw new tab | Playwright smoke test confirms greeting title, underline search, New document action, and dynamic search-results heading | Passed | 2026-06-15 |
| Workspace mobile chrome | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after mobile tab/panel accessibility changes | Passed | 2026-06-15 |
| Workspace mobile chrome | Playwright mobile smoke test confirms tabs scroll with 144px minimum width, side-panel mode buttons are accessible, and document Context drawer appears | Passed | 2026-06-15 |
| Editor mode switch | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after adding Read/Live/Source document modes | Passed | 2026-06-15 |
| Editor mode switch polish | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after compacting the mode switch into a hover/focus icon stack and deferring workspace localStorage hydration | Passed | 2026-06-15 |
| Live mode typography polish | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after aligning live-mode body typography, list markers, and callout wrapping closer to read mode | Passed | 2026-06-15 |
| Callout render and selection polish | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after preserving callout body line breaks and keeping active callout source stable during mouse-drag selection | Passed | 2026-06-15 |
| Workspace public reader | `npm run lint`, `npx tsc --noEmit`, and `npm run build` succeed after adding `/workspace/public/[slug]` and routing signed-in gallery/search public docs there | Passed | 2026-06-15 |
| Code blocks (Phase 24 slices 1-2) | Playwright script against the real dev server + collab service, signed in by minting an Auth.js database session and setting it as the `authjs.session-token` cookie (no OAuth round trip; the session is deleted in the same process). 21 checks: Live mode shows delimiters for the active fence only, reports the language, disables Format for Python and enables it for JavaScript, rewrites through Prettier, and undoes the rewrite in one step; Read mode renders 8 blocks with correct labels and 40 token spans, keeps the HTML fence inert with no `<script>` in the DOM, and Copy reaches the clipboard; Source mode keeps all 16 delimiters literal; a temporarily published public page renders identically. Test document left byte-identical and re-privatised | Passed | 2026-09-24 |
| Code execution (Phase 24 slice 4) | Queue against real Postgres: 28 checks (dedupe, per-user admission, global active limit, profile filtering, attempt-token rejection of late results, transitions, cancellation, lapsed-lease reclamation without replay, queue-wait expiry, retention purge). Cross-process races with separate connections: 6 workers claiming 1 job produce exactly 1 claim; 8 concurrent submissions against a limit of 3 admit exactly 3. End to end through HTTP with a real worker and real containers: 25 checks. Worker crash: hard-killed mid-job, orphaned sandbox stopped itself in 6s, job surfaced as `infrastructure_error` with no runner alive, restart reaped the container and did not re-run it. Browser: 12 checks on Run/Stop/stale/Dismiss, document byte-identical afterwards. Local runs used `runc` under `CODE_RUNNER_ALLOW_UNSANDBOXED=1`; gVisor isolation itself was proven on the mini-PC in slice 3 | Passed | 2026-09-25 |
| Folder templates (plan 31 slice 1) | `server/folder-templates.integration.test.ts` against local Postgres (`TEST_DATABASE_URL`): owner gets the folder's own `.template`, else the nearest ancestor's; a root `.template` applies nowhere; a folder editor with permission on a subfolder only gets nothing, even though the grandparent's `.template` is shared with them directly (the walk ends at the first folder they cannot see), and gets the parent's once that parent is shared with them read-only; a stranger gets nothing; "Edit folder template" finds only the folder's own; `listAgentTasks` hides a dot document's tasks and shows them after a title-only rename (no reindex). Pure resolver, `withoutHiddenDocuments` and the live overlay in vitest. The dialog, link-create and the folder menu item are type-checked only, not clicked through | Passed | 2026-12-06 |
| Template macros (plan 31 slice 2) | `lib/template-macros.test.ts` (21 tests: timestamp validation, every format token, offsets with month-end clamping and leap years, case and whitespace rules, malformed macros left verbatim, single pass, `{{cursor}}` index, CRLF positions), `lib/new-document-caret.test.ts`, `lib/document-templates.test.ts`; the Postgres suite adds `folderMacroValuesForUser`: the owner gets `Food/Recipes/Soups`, an editor of `Soups` alone gets `Soups` (unshared parents stay hidden), a stranger gets empty values. The caret placement in the editor and the dialog's focus hand-off are type-checked only | Passed | 2026-12-06 |
| MCP folder templates (plan 31 slice 3) | The Postgres suite's "MCP create_document body" block drives `planMcpDocumentBody` (the decision `create_document` makes): omitted `markdown` gets the filled template (`{{title}}`, `{{date:…}}`/`{{time}}` from `now`, `{{folderPath}}`, `{{author}}` = nickname, `{{cursor}}` dropped) and names it by id and path; supplied text, including `""`, is kept and the template named; no folder or no template changes nothing; a member who cannot read the template gets neither the body nor a mention. `lib/mcp/template-result.test.ts` pins the result wording. The tool handler itself (zod `now`, calling the plan, `runTool`) and the `instructions` text are type-checked only | Passed | 2026-12-06 |
| MCP `read_asset` | `server/asset-read-access.integration.test.ts` (Postgres, `TEST_DATABASE_URL`): owner, viewer on a document embedding the asset, stranger, public, Binned asset, unfinished upload, document in the Bin. `lib/mcp/read-asset.test.ts`: id and embed parsing; inaccessible, missing and banned answer the same and never reach storage; non-images, oversized, undecodable and storage failures; description hidden from non-owners. `lib/mcp/asset-image.test.ts`: fit, base64 cap, PNG and transparency, EXIF orientation and stripping, first GIF frame. Once by hand with a real MCP SDK client against local Postgres and storage (not kept). Not covered: a real client such as Claude calling it | Passed | 2026-12-11 |
| Template thumbnails (plan 31 slice 4) | `lib/template-skeleton.test.ts` (13 tests: frontmatter skipping incl. CRLF and BOM, a `---` that is not frontmatter, board detection and 2-4 column clamp, each row kind and heading level, width buckets, row cap, fenced code, macros and empty items, empty input, and that no document text appears in the output). `server/template-previews.integration.test.ts` against local Postgres drives `templateSkeletonsForUser`: owner gets shapes for live documents (a deleted or unknown id is absent), a reader gets only the shared one, a stranger gets `{}`. The action's `requireActiveUser`/zod wrapper and the dialog (fetch effect, thumbnail drawing, phone width) are type-checked only | Passed | 2026-12-06 |
| Folder picker | `lib/fuzzy-match.test.ts` (9) and `lib/folder-picker.test.ts` (15): ranking order, highlight indices, sort order, orphan parents, `parentId` cycles, the result cap. Playwright (desktop, local stack with collab): `e2e/folder-templates.spec.ts` (3 tests) opens the picker's popover from the New document dialog, finds a subfolder by fuzzy search and chooses it with Enter (the dialog stays open, the inherited "From this folder" card is selected), creates the document and checks the filled macros, the caret at `{{cursor}}` and editor focus; Escape clears a search, then closes only the popover; the Files panel's "Move to…" dialog files a document. `e2e/media-library.spec.ts` (its "Move to…" step now finds the folder as a `treeitem`) and `e2e/workspace.spec.ts` pass. The fixtures gained `seedFolder`, `documentFolder` and `seedDoc` options (`folderId`, `rawTitle`). Not covered: the Tasks filter, the extension setting, phones, shared folders | Passed | 2026-12-06 |
| Template macro completion | `components/markdown/template-macro-completions.test.ts` (15 tests, fixed clock): the macro found at the cursor (open, closed, never across lines), the name list and its previews, filtering, replacing through an auto-closed `}}`, offset units, ready formats, the preview row, token completion mid-format, `[literal]`, and the template-only gate. `e2e/folder-templates.spec.ts` has a fourth test that types `{{` in a `.template` (a name, a ready format and an offset, each chosen with Enter) and in an ordinary document (no menu). It waits 200 ms before each Enter, like `live-blocks.spec.ts`: CodeMirror ignores Enter for a moment after the menu opens | Passed (unit and e2e) | 2026-12-07 |
| Kitchen pantry, ingredient card, cook mode, dashboard, paste, waste log and agenda | `extensions/kitchen/lib/model.test.ts` (24), `ops.test.ts` (11), `recipes.test.ts` (11), `cook.test.ts` (10), `dashboard.test.ts` (7), `paste.test.ts` (8), `agenda.test.ts` (1), `ideas.test.ts` (5) and `save-recipe.test.ts` (3): the pantry format on real quick-note lines, canonical writing, line edits and batches; freshness (bought, printed, opened, frozen, thawed, user rules); quantities and unit conversion; the ingredient-line parser on pasted captions; recipe matching (exact, contained, staples, family suggestions, aliases, rejections); quick add; containers inside a document; kitchens named without hard-coding; the `.kitchen` rules note (reading, remembering a match, shelf-life overrides over the built-in rules); recipe coverage and ranking; the shopping-list op; wrapping a pasted list into a card; steps after a card (numbered list, Method heading, several cards), timers from step text, "I made this" suggestions (counts, sizes, conversions, spoonfuls, scaling), the cook log attributes and words; the dashboard snapshot (kitchens sorted by name, use-soon with where Freeze goes, shopping with other kitchens, recipes ranked per kitchen with several cards per document merged, first image outside code, folder); paste import (headings and `Fridge:` labels, markers, link lines, receipt prices and totals, remarks into a low level or a note, the user's own two kitchen lists, wrapping a selected list as a pantry); the waste log (add, read, undo, monthly sums, the three-month window across a year); agenda expiries (in the window, past ones on its first day, out items skipped); "what can I make with X" on the user's own stock ("fish fillets" finds the tilapia, every kitchen with it returned for the agent to choose, only the named one when given, sausages in both homes, the recipe that uses it) and the matching fixes it needed (garlic cloves in heads of garlic, a pinch of cayenne, dark soy, mixed fractions, substitutes judged by what an item is); saving a recipe (the layout, a card cook mode reads, cleaned ingredient and step lines, a folder found by name). `lib/template-macros.test.ts` covers placing content at a template's cursor, and `server/extension-documents-create.integration.test.ts` (Postgres, `TEST_DATABASE_URL`) the host's `documents.create` by folder path inside the inherited template, refusing a viewer and a stranger. `editor.test.ts` covers the insert commands, Insert pantry around a selection included. `extensions/calendar/server.test.ts` passes the agenda loader's new settings and documents. `components/markdown/live-blocks.test.ts` checks a widget container is one Live block with its body. `lib/tasks/natural-date.test.ts` covers the past direction. Playwright (desktop, local stack with collab): `e2e/kitchen.spec.ts` (7 tests) opens a seeded pantry in Live mode and checks the Markdown after the − stepper, the level gauge, find-or-add with an expiry, the item dialog (Used 100 g, move to Freezer stamping `:frozen`, the dialog staying open across its own edits), shopping mode's Put away and the toast's Undo; at 390 px the pantry fits and the item sheet docks at the bottom; an ingredient card in a seeded food folder (Kitchen enabled through the `setExtension` fixture) shows "4 of 8" against the current kitchen, converts and scales, remembers a Yes and a No in the rules note (still there after a reload), shows a missing item held by the other kitchen, adds the missing items to the kitchen's list (checked in the stored Markdown), ticks without editing, and shows coverage in Read mode; cook mode walks two steps, starts a timer from "3 minutes", ticks an ingredient in its sheet, and "I made this" (one Keep, one suggestion, leftovers) writes the pantry and `made=1 last=…` on the card, then reopens at step 1 at 390 px; a seeded Food page with all five dashboard blocks shows both kitchens (counts, current one), ranks recipes with uses-soon and missing chips, lists shopping with the other kitchen's hint, filters the gallery by folder, uses up the milk from Use soon and undoes it (checked in the stored Markdown), freezes the spinach, switches kitchens with I'm here now (re-ranked), renders in Read mode, fits 390 px, and opens a recipe from its card; paste a list (rows, "Already here" unticked, "Low", the Freezer heading, link line dropped) adds two items and opens date triage when dated earlier, Tossed from the item sheet writes `:out` and a waste-log line that the `:::use-soon` block on the page shows without a reload, and in Read mode the stepper and the level gauge save through the server (stored Markdown) with Undo; the Tasks page shows past and coming expiries from a seeded kitchen and none once `agendaExpiries` is off. `e2e/kitchen.phone.spec.ts` (Pixel 7, touch) taps the pantry stepper, docks the item sheet at the bottom, pastes a list, checks the dashboard fits with a two-column gallery, and opens cook mode full width. The playground renders the fixture in all four panes. Not covered: a recipe photo in the gallery (unit-tested only), the agent-only actions (`adjustStock`, `matchRecipes`, `cookRecipe` …) from a real MCP client, a timer running out, Wake Lock, a real phone, a viewer (not editor) seeing the pantry read-only in Read mode | Passed | 2026-12-09 |
| Lists: task shorthand and shortcut, Tab with children, Live nesting, blocks in list items | `lib/markdown/lists.test.ts` (34): list item parsing, the `[] ` shorthand, task conversion, Backspace after a box, indent-unit detection, subtrees, Tab/Shift-Tab with children, renumbering (all-alike lists kept), multi-line selections, indenting a block for an item. `components/markdown/live-lists.test.ts` (18, real `EditorState` with the Markdown parser): the task shortcut (conversion, toggling with and without `:done` stamping, selections, code left alone), Backspace and Enter on tasks (ordered ones continue as tasks), Tab through the editor command (caret kept, code and paragraphs fall through), the Live layout per line (depth from the parser for 2-space, 4-space and tab indentation, content lines, quotes ignored), and inserting a fence or image in a list item. Playwright (desktop, local stack with collab): `e2e/lists.spec.ts` (6 tests) types `[] milk` into a task, Enter and Backspace on it, `1. [] ` and one undo back to what was typed; Mod-Enter converts and toggles; Tab/Shift-Tab with children and Tab on a first item; the left edge of every wrapped line of a long bullet, task, ordered and deep item matches its first line within 1px, levels are one step apart whatever the source indentation, and bullets cycle • ◦ •; an indented image and code block sit at the item's text in Live mode and stay in the `<li>` in Read mode; Mod-Alt-C in an item inserts an indented fence. `live-blocks`, `live-links` (desktop and phone) and `workspace` specs pass (58). An image in a list item is still selected (ring and toolbar) by a click. Screenshots at 1440 and 390 px compared by eye. Not covered: a real phone keyboard typing the shorthand (the composition path), Tab in a collaborative session with a second user, drop and paste of an image into a list item (same insertion path as the unit-tested one) | Passed | 2026-12-11 |
| **Gotcha: verify on `localhost`, not `127.0.0.1`** | Under Next 16 `next dev`, loading a page from `127.0.0.1:3000` returns server HTML but the client never hydrates — the HMR socket fails with `ERR_INVALID_HTTP_RESPONSE` and client components such as CodeMirror never mount, with no page error to explain it. The same page on `localhost:3000` mounts in under a second. Cookies must be set on `localhost` to match | Known | 2026-09-25 |

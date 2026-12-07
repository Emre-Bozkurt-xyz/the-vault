# Vault — Progress Tracker

**Archived 2026-12-06. Do not update, and do not read it for current state.**
State is in `docs/STATUS.md`, decisions in `docs/DECISIONS.md`, and each
plan's progress in the "Open steps" table at the end of that plan. Every row
still marked `[ ]` or `[~]` below was moved to its plan (or to `STATUS.md`)
on that date; the marks here were left as they were.

Legend:

```txt
[ ] Not started
[~] In progress
[x] Done
[!] Blocked
```

---

## Phase 0 — Bootstrap

| Status | Task | Notes |
|---|---|---|
| [x] | Create GitHub repo | Remote exists at `https://github.com/Emre-Bozkurt-xyz/the-vault.git` |
| [x] | Create Next.js app | TypeScript + App Router |
| [x] | Install Tailwind | Tailwind v4 from create-next-app/shadcn |
| [x] | Install shadcn/ui | Added Button, Card, Dialog, Input, Dropdown Menu, Avatar, Badge, Textarea |
| [x] | Add Docker Compose Postgres | Local dev database via `docker-compose.yml` |
| [x] | Add Drizzle ORM | Config, DB client, schema, and migrations exist |
| [x] | Add `.env.example` | No real secrets |
| [x] | Add `/api/health` | Checks app and database connectivity |
| [x] | Add basic landing page | Public homepage |
| [x] | Add protected dashboard placeholder | Placeholder route added; auth protection comes in Phase 1 |

Exit criteria:

```txt
App runs locally.
Postgres runs locally.
Health endpoint returns OK.
```

---

## Phase 1 — Auth

| Status | Task | Notes |
|---|---|---|
| [x] | Create GitHub OAuth app | Production OAuth verified |
| [x] | Add Auth.js | NextAuth v5 route at `/api/auth/[...nextauth]` |
| [x] | Add Drizzle/Auth adapter | Auth tables migrated locally |
| [x] | Add login page | GitHub and Google buttons added; require real OAuth env values |
| [x] | Add Google OAuth | Auth.js Google provider added; no schema migration required |
| [x] | Add logout button | Dashboard sign-out form added |
| [x] | Protect dashboard route | Server-side redirect to `/login` |
| [x] | Add session helper | `auth()` exported from `auth.ts` and `lib/auth.ts` |
| [x] | Add user profile display | Dashboard shows email/name from session |
| [x] | Add profile completion gate | Users choose unique username plus free-form nickname after login |
| [x] | Add settings profile editing | Nickname and username can be changed; username availability is checked live |

Exit criteria:

```txt
GitHub login works.
Session persists.
Dashboard is protected.
```

---

## Phase 2 — Documents

| Status | Task | Notes |
|---|---|---|
| [x] | Create documents table | UUID id, owner_id, title, content JSONB |
| [x] | Create document server actions | create/update/archive/list/get |
| [x] | Add dashboard document list | Owned docs |
| [x] | Add `/docs/[docId]` route | Temporary textarea editor page |
| [x] | Add Tiptap editor | JSON storage |
| [x] | Add title editing | Save title |
| [x] | Add save button | Manual save first |
| [x] | Add autosave | Debounced editor autosave plus manual save status |
| [x] | Add soft delete | `deleted_at` |
| [x] | Add empty state UI | Better polish |

Exit criteria:

```txt
User can create, edit, save, reopen, and delete own docs.
```

---

## Phase 3 — Permissions

| Status | Task | Notes |
|---|---|---|
| [x] | Create permission enum | owner/editor/viewer TypeScript union |
| [x] | Create document_permissions table | user_id + document_id |
| [x] | Add `canReadDocument()` | Server-side helper |
| [x] | Add `canEditDocument()` | Server-side helper |
| [x] | Block unauthorized access | Private inaccessible docs return `notFound()` |
| [x] | Add share dialog UI | Smart user search by nickname, username, or email plus role selector |
| [x] | Add collaborator list | Show current collaborators |
| [x] | Add remove collaborator action | Owner only |
| [x] | Add role update action | Owner only |
| [x] | Add shared-with-me dashboard tab | Query permission table |
| [x] | Revamp sharing modal and link access | Sharing moved to a modal with friend-prioritized user autocomplete, thinner access rows, and one stable revocable share link per document; anonymous-readable share links emit social preview metadata |

Exit criteria:

```txt
Permissions are enforced server-side.
Owner/editor/viewer behavior works.
```

---

## Phase 4 — Friends

| Status | Task | Notes |
|---|---|---|
| [x] | Create friend_requests table | requester, recipient, status |
| [x] | Create friendships table | normalized pair |
| [x] | Add user search | Exact registered email lookup for friend requests |
| [x] | Send friend request | Prevents self, duplicates, existing friendship |
| [x] | Accept friend request | Creates friendship |
| [x] | Reject friend request | Updates request |
| [x] | List friends | `/dashboard/friends` |
| [x] | Use friends in share dialog | Friend selector added to document sharing |
| [x] | Add remove friend action | Optional MVP completed |
| [x] | Add username/nickname friend search suggestions | Autocomplete searches nickname, username, and email |

Exit criteria:

```txt
Users can become friends and share docs with friends.
```

---

## Phase 5 — Public Notes

| Status | Task | Notes |
|---|---|---|
| [x] | Add document visibility | private/public |
| [x] | Add public slug | Unique, stable |
| [x] | Add publish toggle | Owner only |
| [x] | Add `/public/[slug]` route | Read-only renderer |
| [x] | Add unpublish action | Owner only |
| [x] | Add public badge | Dashboard/editor |
| [x] | Add copy public link button | Nice polish |
| [x] | Credit published-note owners | Public pages show owner nickname/name, username, and avatar without exposing email |
| [x] | Add public share previews | `/public/[slug]` emits per-document OpenGraph/Twitter metadata and a generated social-card image |
| [x] | Add crawler metadata | `/robots.txt` and `/sitemap.xml` advertise only public home/docs/terms/privacy/published-note routes and keep workspace/share/private surfaces out of indexing |

Exit criteria:

```txt
Published docs are public.
Private docs stay private.
Public page is read-only.
```

---

## Phase 6 — Deployment

| Status | Task | Notes |
|---|---|---|
| [x] | Add production Dockerfile | Next.js standalone output |
| [x] | Add production docker-compose | web + postgres + migrate profile |
| [x] | Add persistent Docker volumes | Postgres data |
| [x] | Add production env file | Verified on server |
| [x] | Run production migration | Verified through deployment |
| [x] | Configure FRP port mapping | Verified live deployment |
| [x] | Configure Caddy route | `vault.ems-place.com` verified |
| [x] | Configure Cloudflare DNS | Domain verified |
| [x] | Update OAuth callback URLs | Production auth verified |
| [x] | Verify HTTPS | `vault.ems-place.com` verified |
| [x] | Verify WebSocket compatibility | Markdown collab deployed and user-confirmed working in production |
| [x] | Add health check monitoring | `/healthz` for liveness; `/api/health` for database readiness |
| [x] | Add backup script | Bash and PowerShell Postgres dump scripts |

Exit criteria:

```txt
https://vault.ems-place.com works.
OAuth works in production.
Documents persist.
Backup works.
```

---

## Phase 7 — Real-Time Collaboration

| Status | Task | Notes |
|---|---|---|
| [x] | Add Yjs packages | `yjs`, Hocuspocus, CodeMirror/Y.Text binding |
| [x] | Create collab service | `scripts/collab-server.mjs` |
| [x] | Add room authorization | Short-lived signed token plus DB permission re-check |
| [x] | Connect editor to Yjs | Owner/editor sessions connect when `NEXT_PUBLIC_COLLAB_URL` is set |
| [x] | Add awareness/presence | Collaboration caret user names/colors |
| [x] | Persist Yjs updates | Collab server stores Markdown text back to `documents.markdown` and persists binary Yjs state in `document_collab_states` |
| [x] | Allow link editors into collaboration | Active members-editor share links can join the normal Yjs room without creating permanent collaborator rows; editor header shows live collaborator avatars |
| [x] | Add collab service to Docker Compose | `vault-collab` container on host port `18211` |
| [x] | Route WebSocket through Caddy/FRP | Production WebSocket path user-confirmed working |
| [x] | Test two browsers/two users | Markdown collaboration user-confirmed working |

Exit criteria:

```txt
Two authorized editors can edit the same document live.
Unauthorized users cannot connect.
```

---

## Phase 8 - Markdown Backbone Pivot

| Status | Task | Notes |
|---|---|---|
| [x] | Write Markdown pivot plan | `docs/09_MARKDOWN_PIVOT_PLAN.md` |
| [x] | Add transitional markdown column | `documents.markdown TEXT NOT NULL DEFAULT ''`; migration applied locally |
| [x] | Make new documents write initial Markdown | Legacy JSON remains active editor/rendering format |
| [x] | Deploy latest Markdown schema migration | Markdown schema deployed and user-confirmed working |
| [x] | Add Markdown renderer | `MarkdownDocument` renders GFM Markdown with sanitized raw HTML, constrained inline styles, and explicit safe media iframe embeds |
| [x] | Add Obsidian-style callouts | `> [!type] Title` callouts render with default Obsidian types/aliases and snippet-ready `.callout[data-callout="..."]` hooks |
| [x] | Add Markdown editor | CodeMirror editor saves `documents.markdown` with Markdown toolbar, autosave, Read/Live/Source modes, and mobile layout pass |
| [x] | Move collaboration to Y.Text | Hocuspocus loads/stores `documents.markdown` via `Y.Text`; CodeMirror binding production-confirmed |
| [x] | Add live preview | Live mode is default; Read shows the fully rendered document, Source shows raw Markdown, and multi-line raw HTML stays source in Live while rendering in Read |
| [x] | Remove legacy Tiptap/ProseMirror code | Tiptap packages, editor components, ProseMirror helpers, and `documents.content` fallback code removed; migration `0005_high_captain_midlands.sql` drops the legacy column |
| [x] | Add document update history | `document_versions` stores batched Markdown checkpoints, manual restore points, and before-restore/before-archive safety snapshots |
| [x] | Add wiki-link rendering slice | Preview/view/public render `[[doc:id|label]]`, unambiguous `[[Title]]`, unresolved states, and external image `![[https://...]]` syntax |
| [x] | Add wiki-link autocomplete | CodeMirror autocomplete refreshes readable documents from `/api/documents/wiki-links` for `[[...]]` links and `![[...]]` embeds |
| [x] | Add source-mode HTML autocomplete | Markdown CodeMirror keeps HTML tag completion available in source/split/live modes alongside wiki-link completion |
| [x] | Add live wiki-link styling | Live mode hides inactive wiki-link markers and styles the visible label |
| [x] | Add document transclusion embeds | Standalone `![[doc]]` embeds render permission-aware document previews in Preview/view/public and Live mode |
| [~] | Add specialized CM6 Live Preview layer | Plan added to `docs/05_EDITOR_AND_COLLAB.md`; asset groups, inactive callouts, standalone document embeds, and GFM tables now use syntax-aware detection plus direct `StateField` block widgets with source reveal; asset groups also expose an icon-triggered formatting panel |
| [x] | Add heading-scoped wiki links | `[[doc#heading]]` links navigate to rendered heading anchors; `![[doc#heading]]` embeds only the selected heading section |
| [x] | Add block and region-scoped wiki links | `[[doc#^block-id]]` targets hidden Obsidian-style block anchors; `[[doc#@region-id]]` targets hidden Vault regions; embeds render only the selected block/region |
| [x] | Add guide/public wiki namespaces | `guide:<slug>` links official docs; `public:<slug>` links published user docs and autocomplete shows publisher usernames |
| [x] | Flatten writing surfaces | Live editor and Preview/public reading modes now use seamless page surfaces instead of large card frames; Live mode hides line-number/fold gutters |
| [x] | Add uploaded document assets | Private R2 upload, permission-checked serving, library/gallery surfaces, editor insertion, asset autocomplete, controlled layout attributes, groups, cleanup, and user docs are implemented |

Exit criteria:

```txt
Markdown is the canonical document source.
Users can edit Markdown with collaboration and live preview.
Legacy ProseMirror JSON is no longer required.
```

---

## Phase 9 - Admin and Official Docs

| Status | Task | Notes |
|---|---|---|
| [x] | Add account roles | `users.role` supports `user` and `admin` |
| [x] | Add ban moderation fields | `users.banned_at`, `users.banned_until`, `users.ban_reason` |
| [x] | Add active-user/admin helpers | `server/authz.ts` gates bans and DB-backed admin role checks |
| [x] | Add admin user moderation UI | `/dashboard/admin` lists/searches users, sets roles, bans/unbans |
| [x] | Add official docs schema | `official_docs` stores admin-authored Markdown guides |
| [x] | Add public docs routes | `/docs` and `/docs/guides/[slug]` render published official docs |
| [x] | Add admin official docs editor | `/dashboard/admin/docs` and `/dashboard/admin/docs/[docId]`, CodeMirror source/split/preview editing, manual saves, no collaboration |
| [x] | Add docs categories and sidebar navigation | `category` and `sort_order` drive readthedocs-style public docs grouping |
| [x] | Add repo-backed canonical docs | `content/docs/**/*.md` merges into the same public/admin docs lists as read-only canonical docs |
| [x] | Seed first official user docs | Added Markdown basics, wiki links/embeds, callouts, snippets, safe HTML/embeds, and sharing/permissions |
| [x] | Add terms page and login acceptance copy | `/terms` renders `content/legal/terms.md`; login links terms before OAuth/dev sign-in |
| [x] | Add privacy policy | `/privacy` renders `content/legal/privacy.md`; login and public landing page link the policy, and crawler metadata includes it |

Exit criteria:

```txt
Admins can moderate accounts and publish official user-facing docs.
```

---

## Phase 10 - Workspace UI Revamp

Reference plan: `docs/10_WORKSPACE_UI_REVAMP_PLAN.md`

| Status | Task | Notes |
|---|---|---|
| [x] | Write workspace revamp plan | Defines Obsidian-like shell, URL philosophy, tabs, side panels, gallery direction, and phased implementation |
| [x] | Add workspace shell skeleton | `/workspace`, icon rail, collapsible left panel, draggable top tab bar with localStorage tabs, new-tab page; `/dashboard` redirects to `/workspace` |
| [x] | Add document file browser panel | Compact owned/shared/published/recent document lists in the left workspace panel |
| [x] | Move document editor into shell | `/docs/[docId]` now renders inside the workspace shell with persistent tabs/file browser and an editor-first canvas |
| [x] | Convert settings/guides/admin surfaces into workspace pages | Signed-in official docs, guide, settings, friends, admin users, admin docs list, and official-doc editor pages render inside the workspace model; anonymous docs routes still use the public docs layout |
| [x] | Add gallery v1 | `/gallery` renders inside the workspace shell and searches public documents by title, owner name, username, and slug; tags, assets, and richer filtering deferred |
| [x] | Move document context tools into right panel | Share, publish, restore points, and archive now live in the workspace right panel instead of the document canvas |
| [x] | Add resizable persistent panels | Left navigation and right context panel widths/collapse state are stored in localStorage and can be changed by dragging panel edges |
| [x] | Add shared protected workspace layout | Protected workspace routes under `/workspace`, `/docs/[docId]`, `/gallery`, and `/dashboard/*` now share `app/(workspace)/layout.tsx` so tab/panel chrome persists across those route changes |
| [x] | Add workspace document state sync | Document pages upsert themselves into the client workspace snapshot, and editor title changes patch open tabs plus workspace document panels immediately instead of waiting for a route switch or refresh |
| [x] | Add real search and gallery side panels | Workspace search quick-opens owned, shared, public, and guide pages; the gallery side panel filters public docs inline and links to the full gallery |
| [x] | Add workspace public reader | Signed-in gallery/search public-document opens now route to `/workspace/public/[slug]`, a read-only workspace-native view; `/public/[slug]` remains the canonical external public page |
| [x] | Surface a document's folder path | A document tab's hover tooltip shows `Folder/Sub/Title`, derived live from the sidebar tree (never stored on the cookie-persisted tab), and the same path renders as a static breadcrumb above the title in the editor and read-only views |
| [x] | Consolidate folder actions into a Folder settings dialog | Default tags and Sharing are tabs of one dialog (`components/folder-settings-dialog.tsx`); the folder three-dot menu no longer forces the action labels to wrap two lines each — `components/ui/dropdown-menu.tsx` was sizing every menu to its 24px trigger via `w-(--anchor-width)` |
| [x] | Add daily asset cleanup | Purges deleted/failed asset rows after 30 days and deletes unreferenced R2 objects under `users/`; scheduled from `instrumentation.ts` in production, with Run now and last-run results under Admin → Assets |
| [x] | Overhaul left side panels | Rail icons only toggle panels; shared `SidePanel` system across Files/Search/Tasks/Gallery/Assets/Docs/Admin with in-panel navigation (assets filters and recent uploads deep-link into `/assets`, gallery views, admin sections) |
| [x] | Polish page gutters, rail behavior, and right panels | `WorkspacePage` gutters for non-document pages; collapsed-rail page icons navigate without opening the panel; shared `ContextPanel` sections for the document and asset panels; asset configure panel moved into the right panel; "…" quick actions with download on asset cards in `/assets` and `/gallery` |
| [x] | Add document actions and right-click menus | Files-panel documents get a three-dot menu (Rename, Move to, Copy link, Move to Bin); right-click opens the row's menu at the cursor for folders, documents, asset cards, and task rows (`components/ui/use-context-menu.tsx`), with Shift+right-click keeping the browser menu |
| [x] | Unify dialogs and confirmations | One dialog shell for every modal (`components/ui/dialog.tsx`), a shared `ConfirmDialog` for folder delete, Move to Bin and asset delete, and a "Don't ask again" box on Move to Bin backed by a Files & assets setting |
| [~] | Final workspace visual pass | Document editor route now uses a centered Obsidian-like editor column with Read/Live/Source modes, a compact hover/focus icon stack for mode switching, and live-mode typography/list/callout styling closer to Read mode; new tab is a raw greeting/search/recent surface; workspace shell has independent scroll domains for center/side panels and hydration-safe persisted chrome state; gallery uses rendered document preview cards; mobile tabs scroll with minimum widths; mobile/tablet chrome sweep landed — a persistent (non-scrolling) bottom action bar exposes Panel/Context/Search/Settings on phones, a fixed context trigger covers the md–lg band, the left/right drawers use the `Sheet` primitive (backdrop-tap/ESC/focus-trap), the settings modal stacks below md, and drawer Gallery/Assets/Admin now navigate like the icon rail; archived documents close their workspace tabs and select the nearest remaining tab; tab reordering now works on touch (pointer-events with press-and-hold, replacing HTML5 drag); a final route consistency pass remains |

Exit criteria:

```txt
Vault opens into an editor/file-browser workspace instead of a dashboard.
Tabs and side panels are persistent workspace UI.
Existing deep links, public pages, share links, and collaboration still work.
```

---

## Phase 11 - Asset Storage and Library

Reference plan: `docs/11_ASSET_STORAGE_AND_LIBRARY_PLAN.md`

| Status | Task | Notes |
|---|---|---|
| [x] | Decide private-by-default storage model | R2 remains private byte storage; Vault owns all asset read/write authorization |
| [x] | Write asset storage and library plan | Covers schema, upload route, private serving, editor insertion, asset library, explicit asset publishing, gallery integration, deployment, and tests |
| [x] | Prepare storage dependencies and env placeholders | `@aws-sdk/client-s3`, `file-type`, private R2 env placeholders, and server-only/lazy-env `lib/storage/r2.ts` helper exist |
| [x] | Add asset schema and migrations | Migration `0011_tiresome_ultimates.sql` adds user quota fields, `assets`, and `document_assets` |
| [x] | Add private upload API | `POST /api/assets` authenticates, checks document edit access, validates file signatures, reserves quota, uploads to private R2, stores metadata, and links to the document |
| [x] | Add private serving API | Permission-checked `/api/assets/:assetId/content` streams from private R2; private linked assets require a signed-in readable document context |
| [x] | Render Markdown asset embeds | `![[asset:id|label]]` resolves through server-provided asset maps; image embeds support controlled layout/align/width/caption/alt attributes and first-pass `:::assets` grid groups in Read mode and inactive Live mode, PDF/file embeds render as compact cards, and selected-embed editor controls exist; public document pages only resolve explicitly public assets |
| [x] | Add editor upload and paste flows | Toolbar file picker, clipboard paste, and drag/drop upload supported through the same asset API |
| [x] | Add asset library page | `/assets` workspace page has a masonry-style owned asset grid, search/filter/sort controls, details/config panel, metadata editing, delete, and copy embed |
| [x] | Add explicit asset publishing | `/assets` can toggle owned assets public/private; publishing documents still does not publish embedded assets, and the owner publish control warns when linked private embeds will be hidden publicly |
| [x] | Add direct-to-R2 multipart uploads with progress UI | Files over 32 MiB upload browser to R2 in parts with a progress queue (bytes, speed, time left, cancel) in `/assets` and the editor; code, tests, and build done. Bucket CORS is applied in production: presigned part uploads straight from the browser work there (large uploads, and on 2026-12-02 every Restore missing files upload, which uses the same multipart path). A >100 MB upload in production was not separately timed |
| [x] | Make per-upload size caps admin-editable | `deployment_settings` row edited under Admin → Assets → Upload limits, clamped to a 95 MiB ceiling that also sizes Next's proxy body buffer (which had been truncating uploads over 10 MB) |
| [x] | Add admin grant for any-file-type uploads | `users.unrestricted_uploads_allowed` toggled per user in the admin panel; other types store as `kind: "file"` and are always served as sandboxed downloads (`lib/asset-delivery.ts`) |
| [x] | Add allowance tiers | 2026-11-24. `user_tiers` (default tier for new signups) set storage quota and any-file-type uploads; per-user overrides win; admin page `/dashboard/admin/tiers`; migrations `0038`/`0039` |
| [x] | Integrate public assets into gallery | `/gallery` lists explicitly public assets alongside public documents |
| [x] | Add cleanup and reconciliation tools | Document saves/collab stores remove stale document-asset links; `assets:audit`, `assets:repair-quota`, `assets:delete-orphans`, and `assets:export` cover unused asset detection, object cleanup, quota repair, and R2 export |
| [x] | Add asset user guides | Repo-backed docs now cover the asset library, privacy/sharing rules, autocomplete, embed syntax, image layout attributes, asset groups, PDF/file cards, and rendered examples |

Exit criteria:

```txt
Users can upload/paste images into private docs, browse owned assets, and publish
individual assets to the gallery without making private document assets public by
default.
```

---

## Phase 12 - Extension Registry

Reference plan: `docs/12_EXTENSION_REGISTRY_PLAN.md`

| Status | Task | Notes |
|---|---|---|
| [x] | Write extension registry plan | Separates core editor features from trusted built-in extensions, covers Markdown blocks, document overlay state, workspace contributions, asset-backed extensions, and a future verified plugin path |
| [x] | Add registry types | Added `lib/extensions/types.ts` for trusted built-in extension manifests, Markdown contributions, document-state overlays, workspace contributions, and permissions |
| [x] | Refactor Live blocks into specs | Asset groups, callouts, document embeds, and GFM tables now flow through internal `LiveBlockSpec`s without changing the rendered behavior |
| [x] | Add document extension state schema | Added migration `0012_tiny_tana_nile.sql`, `document_extension_states`, and permission-checked server helpers for non-Markdown extension data such as stickers and overlays |
| [x] | Add document overlay host | Added `DocumentOverlayHost` around the editor column with a pointer-safe absolute overlay layer for future trusted extension visuals |
| [x] | Flesh out registry groundwork | `docs/12_EXTENSION_REGISTRY_PLAN.md` now defines the next registry runtime, LiveBlockSpec migration, core math slice, extension state runtime, overlay mounting, workspace contribution slots, and prototype order |
| [x] | Add core math rendering | `remark-math` and `rehype-katex` now run in the shared Markdown pipeline; Live mode renders inactive `$$...$$` block math through the Live block registry, active block math previews underneath source, and active inline math tooltips |
| [x] | Move Live block specs into registry | Added `lib/extensions/registry.ts` and route current core LiveBlockSpecs through a `VaultExtension`; splitting specs into separate registry-owned modules remains — **Closed 2026-12-02 as superseded** by the Extension SDK (docs/23, slices 1-7): this registry design was removed in SDK slice 7 and the remaining work exists there in its new form (extensions own their blocks under `extensions/<name>/`) |
| [x] | Add extension state runtime API | Added permission-checked server actions and a debounced client hook for object-shaped document extension state |
| [x] | Prototype stickers extension | `vault.stickers` extension: `ContentPickerDialog` reusable asset picker (debounced search, kind tabs, persisted "include public" toggle), `StickerLayer` overlay with pointer-capture drag and delete, sticker button injected via `MarkdownToolbar.extensionItems`, `stickersEnabled` fetched from `userExtensionSettings` at doc load |
| [x] | Prototype calendar extension | `vault.calendar` block built end-to-end: `lib/calendar.ts` fence/day-math helpers, `calendarStateSchema`, `server/calendar-state.ts` public prefetch, `CalendarBlock` widget, Live-mode `CalendarBlockWidget`, and a toolbar insert (`CalendarToolbarGroup` → `applyFormat("calendar")`) that drops a `:::calendar{id=…}` block with a fresh id. Doc page now fetches `vault.calendar` settings and wires `calendarEnabled`/`weekStartsOn`/`visibility` so the gated toolbar button actually renders. Remaining: command-palette/slash execution of the declared `vault.calendar.insert` command — **Closed 2026-12-02**: rebuilt end to end in SDK slice 3; the calendar declares slash and palette commands in `extensions/calendar/manifest.ts` |

Exit criteria:

```txt
Optional Vault features can register editor blocks, workspace UI, and document
overlay state without becoming hardcoded core editor branches.
```

---

## Phase 13 - Settings Modal and Extension Browser

Reference plan: `docs/13_SETTINGS_AND_EXTENSION_BROWSER_PLAN.md`

| Status | Task | Notes |
|---|---|---|
| [x] | Write settings and extension browser plan | Defines the modal settings UX, user settings storage, extension settings storage, registry metadata additions, extension browser, runtime gating, and stickers-ready checkpoint |
| [x] | Extract existing settings UI | Account/profile/OAuth content now lives in reusable settings components; future sections can be added independently |
| [x] | Add settings modal shell | The workspace settings rail opens a large sectioned modal over the current tab; `/dashboard/settings` remains a direct route that opens the same modal |
| [x] | Add user settings persistence | Migration `0013_majestic_fabian_cortez.sql` adds `user_settings`; server helpers/actions plus modal sections now persist appearance, workspace, editor, files/assets, hotkeys, core features, and advanced preferences |
| [x] | Add named theme runtime | Theme provider supports dark, light, midnight, graphite, paper, and system through `data-theme`, dark-class compatibility, localStorage first-paint mirror, and server persistence |
| [x] | Extend extension registry metadata | Registry types now include descriptions, categories, default enablement, settings metadata, command metadata, contribution selectors, and enabled-extension filtering; remaining work is moving all runtime contribution consumers onto the selectors — **Closed 2026-12-02 as superseded** by the Extension SDK (docs/23, slices 1-7): this registry design was removed in SDK slice 7 and the remaining work exists there in its new form (manifests via `defineManifest`, consumers read them through `lib/extension-host/`) |
| [x] | Add user extension settings persistence | Migration `0013_majestic_fabian_cortez.sql` adds `user_extension_settings`; server helpers and actions persist per-user enablement/settings, validate extension ids against the local catalog, and validate settings through registered schemas |
| [x] | Add local extension browser | Settings modal lists local built-ins, permissions, contribution types, current setting values, enable/disable, reset, and installed extensions; generated editable forms still remain — **Closed 2026-12-02**: extension settings pages are generated from each manifest (`components/settings/ExtensionSettingsPage.tsx`) |
| [x] | Gate runtime contributions by enablement | Registry has enabled-extension selectors; workspace panels, document overlays, and command consumers still need to consume them — **Closed 2026-12-02 as superseded** by the Extension SDK (docs/23, slices 1-7): this registry design was removed in SDK slice 7 and the remaining work exists there in its new form (the host loads editor contributions by enablement) |
| [x] | Add stickers preflight manifest | Disabled-by-default `vault.stickers` local built-in is registered with settings, permissions, commands, and overlay metadata; placeholder gated overlay still remains — **Closed 2026-12-02**: stickers shipped in SDK slice 4 (overlays, `pickAsset`, state) |

Exit criteria:

```txt
The settings modal and extension browser can enable and configure trusted
built-in extensions, and a no-op stickers extension can be toggled without
hardcoded settings or overlay wiring.
```

---

## Phase 14 - Metadata, Tags, Search, and Popularity

Reference plan: `docs/14_METADATA_TAGS_SEARCH_PLAN.md`

| Status | Task | Notes |
|---|---|---|
| [x] | Write metadata/search plan | Documents use frontmatter properties, assets use the same tag vocabulary, tags are global canonical records, tag input is space-separated with underscore multi-word tags, and public content gets likes/views/trending |
| [x] | Add metadata schema | Migration `0014_real_lizard.sql` adds tags, aliases, document/asset tag joins, document metadata, content likes, and content views |
| [x] | Add frontmatter/tag parser | `lib/content-metadata.ts` extracts indexed fields and normalizes space-separated tags |
| [x] | Sync document metadata on saves | Normal saves, restores, and collaboration stores sync frontmatter metadata and document tags |
| [x] | Sync asset tags | Server/API accept optional asset tag arrays, sync `asset_tags`, return asset tag lists, and expose a tag editor in the asset library |
| [x] | Add document Properties UI | Compact Obsidian-style top block rewrites YAML frontmatter for tags, aliases, summary, status, and project |
| [x] | Add tag autocomplete API/UI | `/api/tags/completions?q=&scope=mine|public` returns scoped tag suggestions and counts without leaking private tags; document Properties and asset metadata editors use the shared autocomplete input |
| [x] | Add tag admin management | Admins can create/edit canonical tags, add/remove aliases, see document/asset usage counts, filter unused tags, bulk delete safe unused orphans, and manage tags from `/dashboard/admin/tags` |
| [x] | Replace gallery search backend | Shared parser supports bare mixed search plus `tags:`, `kind:`, `owner:`, `visibility:`, and `sort:` tokens; public document/asset gallery searches push metadata filters into SQL and rank by title/tag/summary/owner relevance when text terms are present |
| [x] | Add likes/views UI and actions | Signed-in like toggle, daily unique-ish view records, public document/asset counts, all-time `sort:score`, and seven-day `sort:trending` gallery ordering are wired |
| [x] | Add Ctrl+K content search | `Ctrl/Cmd+K` opens a grouped keyboard-navigable command palette backed by `/api/content/search` for readable docs, shared docs, owned assets, public content, and official guides |
| [x] | Add metadata/search guide docs | Added repo-backed user guides for document Properties, shared tags, search tokens, asset metadata, and public/private search behavior |
| [~] | Add folder-inherited default tags | `folders.default_tags` (migration `0022`, applied locally) hands tags to every document in a folder and its subfolders. Resolved at sync time by `lib/folder-tags.ts` and unioned into `document_tags` — never written into a document's frontmatter — with the editor's Properties panel showing them as locked chips. Owner-only to set, via the Folder settings dialog. Resolution, union, unfiling, soft-deleted ancestors, cycles, and subtree/delete-path ordering are all verified against real Postgres. `[~]` because the four server actions that wrap the re-sync helpers, and the dialog/Properties UI, have not been exercised end to end in a running app |

Exit criteria:

```txt
Documents and assets share searchable tags/metadata, public content can be
ranked by score/trending, and Ctrl+K can search readable content without
leaking private metadata.
```

---

## Phase 15 - MCP Integration (AI document read/edit)

Reference plan: `docs/15_MCP_INTEGRATION_PLAN.md`

| Status | Task | Notes |
|---|---|---|
| [x] | Write MCP integration plan | Settled decisions: snapshot reads / live edits, attribute AI edits to the user with an `assistant` version reason, self-hosted minimal OAuth AS |
| [x] | Phase 1 — read-only MCP server | `/api/mcp/mcp` via `mcp-handler`; tools `list_documents`/`search_documents`/`get_outline`/`read_document` delegate to `server/documents.ts`; dev auth via `MCP_DEV_USER_ID`; verified end-to-end over JSON-RPC |
| [x] | Phase 2 — collab-safe writes | `lib/mcp/collab-write.ts` connects a Node HocuspocusProvider with `createCollabToken`; `edit_document` (anchored search/replace deltas) + `append_to_document`/`insert_at_heading`; verified edit/append/insert persist through the collab pipeline |
| [x] | Phase 3 — self-hosted OAuth AS | Metadata (RFC 8414/9728) + DCR + `/oauth/authorize` (delegates to NextAuth session, PKCE consent) + `/oauth/token` (auth_code + refresh, S256); `mcp_clients`/`mcp_auth_codes`/`mcp_tokens` tables (migration 0017); `/api/mcp` wrapped with `withMcpAuth`; verified register→token→authed call→refresh |
| [x] | Document lifecycle tools | `create_document` (owner-permissioned, optional title/markdown, metadata synced) and `delete_document` (owner-only soft-delete with `before_archive` snapshot), via `createDocumentForUser`/`archiveDocumentForUser` |
| [x] | Metadata, versioning, and tag-search tools | `update_document` (title→DB, frontmatter→collab via `replaceYTextMinimal`+`updateDocumentMetadataFrontmatter`); `list_versions`/`read_version`/`restore_version`; `restore_document` (un-archive); tag/scope filtering in `search_documents` |
| [x] | Asset discovery + embedding tools | `search_assets` (text/tags/kind) and `embed_asset` (styled `![[asset:…]]{…}` embed via `formatAssetEmbedSource`, collab-safe placement + explicit `document_assets` link). 16 MCP tools total |
| [x] | Phase 4 — hardening | Per-op `assistant` version snapshots (granular undo), "via assistant" badge in history UI, retention cap (newest 30/doc via `pruneAssistantVersions`). 2026-12-02: per-grant (client+user) MCP rate limits, 120 tool calls/min of which 30 writes/min, refused with a JSON-RPC error (`-32029`, retry seconds) (`lib/mcp/rate-limits.ts`); OAuth endpoint limits (register per address, token per address and client, consent per user); consent screen rework (app name marked unverified, redirect host, granted access, account; error screen instead of any redirect; redirect URI policy at registration); observability: one JSON log line per tool call and in-memory per-grant usage, shown on the new Settings → Connected apps page with Revoke. Integration-tested against Postgres; consent screen and settings page not clicked through in a browser. Read-while-hot stays an open item (docs/15). (list_documents pagination/filters done 2026-10-06) |
| [x] | Workspace-context tooling pass | 2026-10-06. Folder paths on every document result, `list_folders`, folder-scoped + multi-term ranked `search_documents` with hit lines, outline/read line numbers, `list_deleted_documents`, folder-aware `create_document`, `move_document`, `create_folder`, `disabledExtensions` in discovery, readable action input errors, MCP server `instructions`. Unit-tested; **not yet run against real Postgres/collab** |

Exit criteria:

```txt
External AI clients can authenticate via OAuth and read/edit a user's documents
through the collaborative editor without conflicting with live editors.
```

---

## Phase 17 - Polish, Hardening, and CSS Snippets

Reference plan: `docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md`

| Status | Task | Notes |
|---|---|---|
| [x] | Write audit + snippets plan | 2026-07-02 review: no CSP/security headers, `className`-on-`*` sanitize hole (app-class borrowing → viewer UI spoofing), no tests over the sanitize pipeline, globals.css monolith, undocumented `vault-md-*` contract, duplicated render pipelines |
| [x] | Phase 0 — hardening blockers | Done: `proxy.ts` CSP (enforced + report-only nonce) + security headers; `className` lockdown via `lib/html-class.ts` + extracted `lib/markdown/sanitize.ts`; vitest suite (48 tests); `globals.css` split into `app/styles/*`; `DocumentCanvas` + containment; `lib/rate-limit.ts`; `docs/CSS_CONTRACT.md` |
| [x] | Phase 1 — schema + compiler | Migration `0018`; `lib/snippets/compile.ts` (css-tree: allowlists, scope rewrite under `[data-vault-snippet-scope]`, keyframe rename, no url()/network, AST re-serialize, reduced-motion reset) + golden unit corpus; `server/snippets.ts` + `server/snippets-actions.ts` CRUD/attach/compile |
| [x] | Phase 2 — manager + editor UX | Done: Settings→Snippets section with list/create/delete + CodeMirror CSS editor (draft-compile preview + diagnostics) + global opt-out. 2026-12-02: the same manager is also a workspace tab, `/snippets` (page type `snippets`, `?snippet=<id>` opens one), reached from the palette's "Manage snippets", the Styling card and Settings' "Open in a tab"; on an owned document the palette's "Attach snippet…" reveals the Styling card (`open-styling` document command) |
| [x] | Phase 3 — viewer application | Scoped nonce'd `<style>` on all four read surfaces via `DocumentStyling`; containment; per-view pill; `appearance/snippets` global opt-out; owner "Styling" card (`DocumentSnippetsPanel`). Playwright smoke `e2e/snippets.spec.ts` added 2026-12-02 |
| [x] | Phase 4 — editor live mode + polish | Done 2026-12-02. Live mode carries the scope on `.cm-content` (never Source, no remount on a mode switch), with containment, a three-class lift over the editor's own decoration styles and the Live class aliases (`lib/snippets/live-aliases.ts`); collaborators' editors respect the global opt-out; compile + serve caches (`lib/snippets/cache.ts`, bounded LRU by content hash); per-page `<style>` dedupe (`SnippetStyle`); guide examples gallery compiled in a unit test. Same-origin asset `url()` stays in Phase 5 |

Exit criteria:

```txt
Owners can author, validate, and attach CSS snippets; every viewer sees them
applied only inside the document body, can disable them, and no snippet can
affect app chrome, other pages, or the network.
```

---

## Phase 18 - Editor Slash Commands

Reference plan: `docs/18_EDITOR_SLASH_COMMANDS_PLAN.md`

| Status | Task | Notes |
|---|---|---|
| [x] | Write editor slash commands plan | Two-surface rule: markdown insertions → editor slash menu, non-markdown operations → workspace command bar; calendar is dual-surface, stickers stay bar-only |
| [x] | Slice 1 — core slash completion source | Done 2026-07-11: `components/markdown/slash-commands.ts` registered as a 4th `autocompletion` override in `MarkdownEditor`; 15 core items reuse `applyFormat`/`insertBlock`; triggers only at line start/after whitespace, excluded in frontmatter/fenced/inline code; uses CodeMirror's native filter (token+keywords in `label`, human name in `displayLabel`, `validFor`) so Enter/Tab accept via the existing `acceptCompletion` binding; `apply` deletes the `/query` then inserts. 10-test vitest (`slash-commands.test.ts`) covers the exit criteria |
| [x] | Slice 2 — extension slash contributions | Done 2026-07-11: `SlashCommandContribution` type + `markdown.slashCommands` manifest field (markdown-only, no `MarkdownFormat` coupling; factory `insert.markdown` for per-insert ids); registry `getSlashCommandContributions()`; `vault.calendar` declares its slash item in the catalog; editor builds enabled items from the registry filtered by a new `enabledExtensionIds` prop (client-side, since the `insert` factory can't cross the RSC boundary) and passes them to the source. Calendar now appears in the slash menu only when enabled; 3 added tests |
| [x] | Ranking pass (both surfaces) | Done 2026-07-11: slash menu no longer sets a CodeMirror completion `section` (sections were ordered by array position, burying a fully typed `/calendar` under "Blocks"); ranking is now pure fuzzy score. Command palette command-mode gained `components/workspace/command-ranking.ts` (`rankCommands`: exact > token-prefix > word-boundary > substring > keyword tiers + whole-query prefix bonus) and renders a flat ranked list while querying, grouped browse only when empty. Tested (`command-ranking.test.ts`) |
| [x] | Slice 3 — polish | Done 2026-07-11: `editor/defaults.slashMenu` toggle (Settings → Editor, default on) wired through `buildPreferences` → `slashMenuEnabled` editor prop → conditional source registration; tooltip glyph icons per item via CodeMirror `type` + `.cm-completionIcon-vault-*` CSS in `components.css`; `content/docs/getting-started/markdown-basics.md` gains a Slash commands section. No grouping (per decision). Deferred: none |
| [x] | Command palette navigation commands | Done 2026-07-11: added Friends (all users) and Admin (gated on new `useWorkspaceIsAdmin` from `WorkspaceChrome`) navigation commands to `/` command mode. Decision (2026-07-11): app-section navigation lives behind `/` only — a brief experiment that also injected nav commands into plain-text content search was reverted because it conflated "find content" with "go to a section" (VS Code–style separation: `/` = commands/navigation, plain text = content search) |

Exit criteria:

```txt
Typing "/" in an editable document opens a filtered insert menu at the cursor;
picking an item replaces the "/query" text with the block; extension items
appear only when the extension is enabled; literal slashes in prose and URLs
never trigger the menu.
```

---

## Phase 19 - PWA and Mobile Safe-Area

| Status | Task | Notes |
|---|---|---|
| [x] | Web app manifest + icons | Done 2026-07-23: `app/manifest.ts` (`display: standalone`, `start_url: /workspace`, dark theme/background, `any`+`maskable` icons); grayscale "vault door" icons generated with `sharp` (`app/icon.svg`, `app/apple-icon.png`, `public/icons/icon-{192,512}.png`) |
| [x] | Standalone display + iOS/Android meta | Done 2026-07-23: `viewport` export with `viewportFit: "cover"` + dark/light `themeColor`; `appleWebApp`/`applicationName`/`formatDetection` metadata; Next 16 emits `mobile-web-app-capable` and iOS 16.4+ uses the manifest `display` |
| [x] | Update-safe service worker + registration | Done 2026-07-23: `public/sw.js` network-first for navigations/HTML, cache-first only for fingerprinted immutable assets, `skipWaiting`+`clients.claim`; registered production-only via `components/pwa/ServiceWorkerRegistrar.tsx` (`updateViaCache: "none"`, reload once on `controllerchange`) |
| [x] | Safe-area insets (notch / home indicator) | Done 2026-07-23: `.pt-safe`/`.pb-safe`/`.pl-safe`/`.pr-safe` utilities applied to `VaultWorkspaceShell` container + both mobile drawers so chrome/scroll content clears the notch, iOS home indicator, and landscape cutouts (0 in browser/non-notched — no visual change). Bottom-center tap targets already avoided (fixed bottom buttons are desktop-only) |
| [~] | Manual on-device visual pass (iPhone + Android) | Build/head-tag/manifest verified; real-device install + standalone look + safe-area feel on physical iPhone/Android still worth a manual check |

Exit criteria:

```txt
On mobile, "Add to Home Screen" installs Vault; launching it shows the app
without browser UI (standalone), with the workspace chrome and content clearing
the notch and home indicator; deployments appear without a stale-content delay.
```

---

## Phase 20 - Den Embed Bridge

Reference plan: `docs/DEN_EMBED_BRIDGE.md`

| Status | Task | Notes |
|---|---|---|
| [x] | §A — Identity | `GET /api/me` (bearer via `resolveAccessToken`) returns `{ userId, name, image }`. §A.2 was verification-only: `/oauth/authorize` already names the requesting client and lists the granted scope via existing dynamic registration (`/oauth/register`); no change needed |
| [x] | §B — Read APIs | `GET /api/embed/documents/:id/metadata` (`{ id, title, ownerName, snippet, updatedAt, canEdit }`, permission-checked, 404 on unreadable) and `GET /api/embed/documents/:id/rendered` (`{ html, assets }` via `renderToStaticMarkup(<MarkdownDocument/>)` over the existing sanitize pipeline, Node runtime) |
| [x] | §C.5/6 — Editor portal + boot-session exchange | `POST /api/embed/editor-session` (rate-limited, `canEditDocument`-gated) mints a single-use boot token; `app/embed/editor/[docId]/page.tsx` (outside `(workspace)`) resolves the acting user from the boot token only (no session cookie), re-derives role via `getDocumentAccess`, and mints a normal `createCollabToken` room token — the embed editor is a stock Hocuspocus client, no markdown-overwrite side path. New `lib/embed-boot-token.ts`, `server/embed.ts`, `embed_boot_token_uses` table (migration `0019`) |
| [x] | CSP/XFO carve-out for `/embed/...` | `proxy.ts` omits `X-Frame-Options` and `lib/security/csp.ts` swaps `frame-ancestors` to `EMBED_FRAME_ANCESTORS` (env-configured, defaults to `https://den.ems-place.com`, never degrades to `*`) only under `/embed/`; every other route unchanged (verified via `git stash` lint/test baseline comparison). New tests in `lib/security/csp.test.ts` |
| [x] | Embed editor cookie-dependent requests fix | Follow-up bugfix: the framed embed editor never had a Vault session cookie, so saving/private-asset-images/asset-completions/asset-link/upload/wiki-links all failed. Fixed with a new multi-use embed session bearer token (`lib/embed-session-token.ts`, minted by the embed page once edit access is confirmed), a new `POST /api/embed/documents/[id]/content` route (re-checks `getDocumentAccess`/`canEdit` on every call, delegates to shared `saveMarkdownDocumentCore`/`saveDocumentTitleCore` extracted from `server/documents.ts`), a `MarkdownEditor` `embedSessionToken` prop wired into `saveDocument` + the asset/wiki-link fetches, and a cookie-first/bearer-fallback identity resolver on the asset content/completions/link/upload routes and `/api/documents/wiki-links`. `/rendered`'s cached-HTML private-asset limitation is unchanged (different problem, out of scope). See `docs/project-knowledge.md` 2026-07-27 changelog entry |
| [x] | Ban-bypass fix on the embed bridge | The token-authenticated entry points (`editor-session`, the embed page, `documents/[id]/content`) skipped the ban check, since `requireActiveUser()` redirects and can't be used from a token route — a banned account could keep editing through the embed portal for its tokens' lifetime. Added `isUserActiveById` to `server/authz.ts` (non-redirecting, id-based, reuses `isUserBanActive`) and called it in all three; banned users now get the same opaque 404 as any other unreadable case |
| [x] | §C.7 — Group ownership (`groups`/`group_members`/`documents.owning_group_id`) | Migration `0020`. `getDocumentAccess` (`lib/permissions.ts`) gains group membership as a third "at most editor" source (`isMemberOfGroup`), alongside direct permissions and folder inheritance; structural rights (share/delete/publish) stay tied to document ownership, unchanged. Mirrored into the hand-maintained SQL twin in `scripts/collab-server.mjs` `onAuthenticate` (a `group_members` `EXISTS` clause alongside the existing folder-chain CTE) — this is what makes revocation work at all: a removed member loses edit on their next collab reconnect, not just at room-token expiry |
| [x] | §C.8 — Services + service principal / service tokens | New `services`/`group_members`/`groups`/`service_tokens` tables (migration `0020`). `services.principalUserId` uses `onDelete: "restrict"` (not `cascade`, unlike every other `users.id` FK in the schema) so deleting the principal is blocked outright rather than silently cascade-deleting every group doc it owns. `lib/service-tokens.ts` (pure hash/generate, tested) + `server/services.ts` `resolveServiceBearerToken` (hash lookup, checks both token and service `revokedAt`, best-effort `last_used_at` bump) mirror `resolveAccessToken` in `lib/mcp/oauth.ts` |
| [x] | §C.9 — Group + membership API | `POST /api/embed/groups` (`{ name }` → `{ groupId }`), `POST /api/embed/groups/:id/members` (`{ vaultUserId }`, idempotent add), `DELETE /api/embed/groups/:id/members/:vaultUserId` (idempotent remove) — all service-bearer-authenticated. Every group-scoped route re-verifies `groups.serviceId` matches the caller's own service (`getServiceOwnedGroup`) before touching it, so one integrating service can never read/write another's groups. Membership stays read-only in Vault's own UI (below) |
| [x] | §C.10 — `POST /api/embed/documents` (create + clone) | Single route branches on presence of `sourceDocumentId` in the body. Create: `{ title, groupId }` → `{ documentId }`. Clone: `{ sourceDocumentId, groupId, title? }` → `{ documentId }`, checks read access against the **service principal** (the caller is authenticated as the service, not a particular Vault user), copies `markdown` and every `document_assets` link row unstripped (those rows are themselves access grants — `server/assets.ts` `getReadableAsset` — so group members inherit private asset access for free). No Vault-side confirmation-warning UI was built for clone: the route is a machine-to-machine owner op with no Vault UI entry point, so that concern (mentioned in the settled-design block) belongs to Den's own UI, not this codebase |
| [x] | Group docs in the workspace file browser | `server/services.ts` `listServiceGroupsForUser()` (inner-joins `group_members` → `groups` → `services`, so a plain/non-service group — `serviceId` null — is naturally excluded), wired into `getWorkspaceData()` and a new `ServicesSection` in `components/workspace/WorkspaceFileBrowser.tsx`. Iterates `services` rows generically — no "Den" string anywhere in the component. Section is hidden entirely when the user has no service-group memberships (the common case). Read-only: no leave/join controls |
| [x] | Seed script: service registration + principal bootstrap | `scripts/seed-service.mjs` (`npm run seed:service -- --slug den --name Den [--icon 💬]`). Idempotent by `slug`; creates the `services` row, a principal `users` row, and prints an initial `service_token` plaintext once. The principal's email uses the RFC 2606 `.invalid` TLD (guaranteed unresolvable/unissuable, so no OAuth provider can ever vouch for it as verified) and **no `accounts` row is created for it**. Verified against `auth.ts`: session strategy is `"database"`, and the codebase sets no `allowDangerousEmailAccountLinking` anywhere (confirmed via grep and `docs/04_AUTH_AND_PERMISSIONS.md` §4's explicit warning against enabling it), so even the hypothetical of an OAuth provider presenting a matching email would fail closed at Auth.js's account-linking step rather than silently sign the principal in |
| [ ] | **Future work:** `/dashboard/admin/services` admin page | Deferred by owner decision 2026-07-27 in favour of the seed script for v1. Would follow the established `app/dashboard/admin/` pattern (users/docs/tags): promote a registered `mcp_clients` row into a service, mint/rotate/revoke `service_tokens`, show `last_used_at`. Until it exists, rotating or revoking a service token requires a server-side script run — worth building once a second service actually integrates |
| [x] | Clone made user-delegated (contract revision) | Clone previously checked source read-access against the **service principal**, making a user's own private document unclonable — the primary case create-or-clone exists for. `POST /api/embed/documents` (clone form only) now takes two credentials: the service token in `Authorization` authorizes writing into the group, and the acting user's existing OAuth access token in `X-Vault-Acting-User-Token` authorizes reading the source. Also requires the acting user to be unbanned and **a member of the destination group** — the service can already read that user's docs, but cloning re-exposes the content to other people, so the destination must be a circle the user is already in. Create form (`{ title, groupId }`) unchanged, still service-only. **§4 contract revised — Den needs the matching change; see the "Contract revision 2026-07-27" block in `docs/DEN_EMBED_BRIDGE.md` §4 for the request shape, the ordered check table, and the Den-side checklist** |
| [x] | Immediate collab revocation on member removal | Done 2026-12-02 (docs/28_COLLAB_HARDENING_PLAN.md): the collab server re-checks open sessions when the web app reports an access change (`vault_collab_access`, sent from every path that can remove edit access) and every 2 minutes; a session that lost access is closed and the editor turns read-only. Bans are now enforced on the socket too |

Exit criteria:

```txt
Den can complete authorize -> token -> /api/me end to end; fetch permission-
correct metadata/rendered HTML for a doc it can read (private docs 404, not
403); and open a working Live-mode collaborative editor in an iframe via a
short-lived single-use boot token, with framing locked to the configured
origin and every non-embed route unaffected. A group can own a document, a
group_members row grants edit through getDocumentAccess (and the collab
connect-time re-check), adding/removing a member grants/revokes edit, and the
owner-op APIs (groups, membership, create/clone) are idempotent under repeat
calls. All implemented and type-checked/tested; not yet exercised against a
real database or a real Den client (see the 2026-07-27 "Group ownership"
changelog entry in docs/project-knowledge.md for what still needs manual
verification).
```

---

## Phase 23 - User Guides for Recent Features

| Status | Task | Notes |
|---|---|---|
| [x] | Guides for the switchable extensions | Done 2026-09-18. New `content/docs/extensions/`: `extensions-and-settings`, `dictionary`, `calc`, `calendar` |
| [x] | Guide for folders and default tags | Done 2026-09-18. `content/docs/getting-started/folders-and-default-tags.md` |
| [x] | Cross-references from existing guides | Done 2026-09-18. Aliases-as-link-targets and definition hover previews in `wiki-links-and-embeds`; inherited tags in `properties-tags-and-search` |
| [x] | No repo-doc references in user-facing text | Done 2026-09-18. Fixed the `vault.dictionary` description; `lib/repo-docs.test.ts` guards it, and §18 records the rule |
| [ ] | Guide for stickers | Mentioned in the extensions overview only; its UX has not been verified, so it has no guide of its own yet |

---

## Phase 22 - Settings Pages and Extension Settings

Reference plan: none (grown out of `docs/13_SETTINGS_AND_EXTENSION_BROWSER_PLAN.md`).

| Status | Task | Notes |
|---|---|---|
| [x] | One shared settings page builder | Done 2026-09-17. `components/settings/buildSettingsPages.tsx` replaces hand assembly in both `WorkspaceSettingsModalMount` and `/dashboard/settings`, which had drifted (no Snippets page on the dashboard). `SettingsModal` takes `SettingsPage[]` instead of a prop per section, and no longer resets its page from an effect |
| [x] | Sidebar titles only; page keeps its description | Done 2026-09-17. One-line nav entries; the description is one muted line under the page title |
| [x] | Extensions group, visually separated | Done 2026-09-17. Below a rule with a small label, no icons, indented to align with core labels |
| [x] | Merge the two extension pages into one | Done 2026-09-17. "Extension browser" + "Installed extensions" → **Extensions**; a **Settings** button jumps to an extension's own page via `SettingsNavigationContext` |
| [x] | Generic extension settings form | Done 2026-09-17. `ExtensionSettingsPage` renders declared fields and saves through `upsertUserExtensionSettingsAction`, which already validated but had no UI. Lowkey styling: no card, hairline rows, muted id/version footer with Reset |
| [x] | Host-rendered `folder` field type | Done 2026-09-17. Options are the user's own folders; a deleted chosen folder shows as "Unavailable folder" |
| [x] | Revalidate the layout on extension changes | Done 2026-09-17. Enable/disable, save and reset revalidate `"/"` so the layout-mounted modal gains and loses pages without a reload |
| [x] | Page descriptions wrap | Done 2026-09-18. They were clipped to one line, so a long description — an extension writes its own — lost its ending |
| [ ] | Browser pass over the new settings modal | Needs a signed-in browser session; the routes compile and build clean, but no page has been clicked through |

---

## Phase 21 - Dictionary Extension

Reference plan: `docs/20_DICTIONARY_EXTENSION_PLAN.md`

Follow-up proposal: `docs/21_DEFINITION_AUTHORING_AND_PREVIEWS_PLAN.md`.
Planning only; the original completed slices below retain their historical status.

| Status | Follow-up task | Notes |
|---|---|---|
| [x] | Draft definition UX and body-storage proposal | 2026-09-18. Current-code review and proposed workflow documented; layout/design choices remain open to feedback |
| [ ] | Distinct term styling and compact shared preview | Live/Read parity, empty definitions, first-mention behavior, header Open action |
| [ ] | Body-first definitions and legacy compatibility | Bounded valid excerpts, server/agent contracts, preserve existing summaries |
| [ ] | Shared Live editor in definition composer | Local drafts, explicit reuse, canonical links, Create and open |
| [ ] | Verify revised definition workflow | Browser behavior, permissions, legacy definitions, source-editor regression checks |

| Status | Task | Notes |
|---|---|---|
| [x] | Slice 1 — Data and resolution | Done 2026-09-17. `lib/definitions.ts` (`definitionTagSlug`, `reservedTagCategory`, `definitionPreview` — summary else first body block, skipping fences, `:::` directives, headings, breaks, callouts, region markers and standalone transclusions; Markdown out, bounded at 600 chars). `WikiLinkResolution` gained `isDefinition` + `preview`. `buildWikiLinkResolutionMap` **moved to `lib/wiki-links.ts`** so it is testable at all, which surfaced a latent bug: it built the resolution object twice (doc keys, then the title loop), so a new field could reach one set of keys and miss the other — now one memoized object per document, plus claim dedupe by id. Aliases register `wikiTitleKey` entries (title beats alias; alias collisions `ambiguous`; no stemming). New private `listDefinitionDocumentIds` in `server/documents.ts` (one narrow indexed join, unscoped by design) wired into both resolution callers; official docs untouched (no tags on guides). `TagCategory` gained `"system"` with no migration, stamped and self-healed by `ensureTags`, and added to `server/tags-admin.ts`'s list so `updateTagAction` cannot silently declassify it. +31 tests (415 total), lint at baseline, build clean, verified against real Postgres including a definition tagged **only** by folder inheritance |
| [x] | Slice 2 — Hover card on read surfaces | Done 2026-09-17. `components/markdown/DefinitionPreviewCard.tsx` on `@base-ui/react/preview-card` (hover delay 250ms over the 600ms default, `safePolygon` path into the card, focus/Escape/outside-press for free). Reached from `MarkdownDocument`'s existing `a` override via `buildDefinitionsByHref` — a reverse `href -> definition` index cached against the resolution map's identity, so **no raw HTML and no sanitizer change**. The card takes the rendered preview as a **node**, not Markdown, so it never imports `MarkdownDocument` back (that cycle would resolve to `undefined` at module init); the caller renders it with `disableLinks`, which is also what caps preview depth at zero. CSS: `.vault-md-definition-link` is weight-only (550, no underline, no colour), card classes in `app/styles/components.css`, all four registered in `docs/CSS_CONTRACT.md`. Native `overflow-y` on the card body rather than Base UI `ScrollArea` — one less component tree for a scrollbar we do not restyle. 421 tests (+6) |
| [x] | Slice 3 — Live-mode parity | Done 2026-09-17. New `components/markdown/live-definitions.ts`. **Two deviations from the plan, both deliberate**: (1) no per-target `data-` attributes on the wiki-link decoration — the hover handler resolves the target from live document state (`view.posAtDOM` -> `findWikiLinkAt` -> `wikiKeyForTarget`), which is less code *and* cannot go stale the way an attribute baked in at decoration time can; (2) Live-mode definition links keep their existing wiki-link styling (weight 500 + primary underline) rather than gaining the Read-mode weight — a wiki link in the editor already announces itself. Every timer lives in the extension closure: the editor builds extensions inside a `useMemo`, so a React ref read from there is a render-time ref access and a `useMemo` holder is worse (the compiler treats it as immutable) — only React's stable `setState` crosses the boundary. The closure keeps the card open by checking `.vault-md-definition-card:hover` when its close timer fires, which is how the pointer can travel into a card that scrolls. Cards are mouse-only (a tap would open one a reader cannot dismiss), and close on keydown and on scroll. 428 tests (+7 for `findWikiLinkAt`), editor lint back to its exact 8-error baseline |
| [x] | Slice 4 — Authoring | Done 2026-09-17. Registered `vault.dictionary` (`lib/extensions/catalog.ts`, `defaultEnabled: false`) contributing `/def` and `/term`. **Framework change**: `SlashCommandContribution.insert` is now optional beside `run?: { command: string }` naming a host capability; `buildItems` filters out any item whose command the editor does not provide (and any declaring neither), so an extension can never advertise something that would do nothing when picked. `/def` opens `NewDefinitionDialog` prefilled from the selection, calls the new `server/definitions.ts` `createDefinitionDocumentAction` (reuses an existing same-titled definition rather than duplicating it; writes `tags: definition` into the frontmatter so the document survives a move; syncs metadata immediately so it previews before its first save), inserts `[[Title]]`, and opens a **background tab** via the new `dispatchWorkspaceOpenTab` workspace event — it never navigates away from the sentence being written. `/term` opens the wiki-link completion narrowed to definitions via a new `definitionScopeField` CodeMirror `StateField` keyed to the `[[` it inserted (a React store cannot work here: a memoized object whose handlers mutate it makes the React Compiler lint skip the whole component). New `editor.definitionFolderId` preference with a folder picker in Settings -> Editor, fed by `listDefinitionFolderOptions`; re-validated server-side on every use so a deleted or unshared folder falls back to the current document's folder instead of failing. 432 tests (+4), `MarkdownEditor.tsx` lint **6 errors, below its 8-error baseline** |
| [x] | Slice 5 — Agent actions | Done 2026-09-17. `listDefinitions` (workspace, read, optional query over terms and aliases), `listUndefinedTerms` (document, read — wiki links that reach no definition, most-referenced first) and `defineTerm` (workspace, mutates — creates with a summary, or reports the existing definition it kept). Handlers import no `db`: a new `context.definitions` capability carries `list` (with `document:read`) and `create` (with `document:write`), built by the dispatcher in `server/extensions.ts` — top-level like `fx`, since it is user-scoped either way. New `server/definitions.ts` `listDefinitionsForUser` (read scoping mirroring `listWikiLinkResolutionsForUser`) and `createDefinitionForUser` (the action core, so the dispatcher need not re-resolve a session). `extractWikiLinkTargets` gained a counting sibling `countWikiLinkTargets` rather than a duplicated scanner, because a `Set` cannot answer "leans on this five times". 447 tests (+15). Read scoping verified against real Postgres: mine, shared-with-me and public appear; another user's private definition, a soft-deleted one and an untagged one do not |
| [x] | Ergonomics A — `/def` writes the definition | Done 2026-09-17. The dialog gained a Definition line written to `summary:`; without it a fresh `/def` had nothing to preview and its links rendered as plain wiki links. A background tab now opens only when the definition was left blank |
| [x] | Ergonomics B — a way out of the card | Done 2026-09-17. The **Open** footer link the plan called for and slice 2 omitted |
| [x] | Ergonomics C — define from an unresolved link | Done 2026-09-17. Hovering an unresolved `[[Term]]` in Live mode offers **Define**, prefilled, inserting no second link. Only title keys qualify (`isUndefinedTermKey`), and it follows the extension switch |
| [x] | Ergonomics D — emphasize first mention only | Done 2026-09-17. A viewer *reading* preference, not a document property. `definitionMentions` threaded like `headingIds` so it spans every Markdown segment; `--quiet` modifier returns weight to inherit |
| [~] | Verification pass over slices 2–5 and A–D | 2026-09-18: server side done against real Postgres — 6 live cases over `createDefinitionForUser` (summary YAML escaping, tagging, folder resolution, reuse without overwrite, fallback from a foreign folder), `listDefinitionsForUser` and the real `listWikiLinkResolutionsForUser`; plus the public read surface end-to-end. **Interactive surfaces still unverified** (settings pages, `/def` dialog, Define-from-unresolved card, card footer, first-mention emphasis): they need a signed-in browser session |

Exit criteria:

```txt
A document tagged `definition` (by frontmatter or by a folder's default tags)
is reachable as `[[Term]]` or by any of its aliases; hovering that link shows a
rendered miniature of the definition, identically in Live mode, Read mode, and
on a public page with no account; the link reads as slightly bolder prose and
nothing else; `/def` creates a definition without moving the viewport off the
sentence being written; and the three agent actions answer "what is defined"
and "what is referenced but undefined" over a real vault.
```

---

## Phase 24 - Code Blocks and Multi-Language Execution

Plan: `docs/22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` (2026-09-24).
Slices 1-5 are implemented. All six languages run end to end locally under `runc`; slices 4 and 5 still need deploying to the mini-PC and verifying under gVisor.

| Status | Task | Notes |
|---|---|---|
| [x] | Record staged architecture and acceptance criteria | Highlighting and explicit Format first; queued server-side execution for Python, JavaScript, Java, Haskell, C, C++, and C#; fresh sandboxes, one worker initially, multiple hosts later |
| [x] | Slice 1 - Language catalog, fence ranges, highlighting, Copy | Done 2026-09-24. `lib/code/languages.ts` is the one catalog (17 languages, aliases, grammar name, optional Prettier parser); `components/markdown/code-fences.ts` derives fence/body ranges from `FencedCode` nodes, replacing the old `^```` line scan (`getCodeFenceLines`/`codeFenceBlockRange`/`isCodeFenceLine` all deleted) so tilde fences, longer fences, and list/blockquote nesting work. `rehypeCodeHighlight` runs `lowlight` after BOTH sanitizers, so no allowlist changed; Live mode mounts real `@codemirror/lang-*` grammars. Read/public/embed get a language label + Copy via `CodeBlock.tsx`, with Copy hidden from non-hydrating static markup. Idle Live fences hide their delimiters again, now from `CodeMark` nodes. Unknown/`txt` stays plain; bodies over 32 KiB fall back to plain text |
| [x] | Slice 2 - Explicit browser formatting | Done 2026-09-24. Prettier standalone in a terminable module worker (10s timeout, pinned host-owned options, no plugin/config/network loading) for JS/TS/JSX/TSX, JSON, HTML, CSS, YAML. `formattedCodeChange` rejects a changed document, an unclosed or ambiguously indented fence, oversized output, and any result that would close its own fence; the edit is one `isolateHistory` transaction bracketed by `stopCapturing()` so it is exactly one undo step through Yjs. Native formatters (Ruff, google-java-format, Ormolu, clang-format, CSharpier) deliberately deferred to the job service in slice 4 |
| [x] | Follow-up - Fence language picker | Done 2026-09-24. Not in the original slice list; added because changing a fence's language otherwise meant hand-editing the info string. Toolbar `<select>` over the catalog, rewrites only the language word, preserves fence metadata, keeps an unknown hint selectable, one undo step |
| [x] | Slice 3 - Runner proof and backend selection | Done 2026-09-24 on the mini-PC (N150, 4 cores, gVisor `release-20260921.0`). **Isolation 12/12** — network/DNS denied, read-only root, unprivileged, no-new-privs, fork bomb and memory hog killed, timeout kill, gVisor kernel confirmed, mid-run cancellation, no surviving containers. **Six languages run**, warm: Python 254ms, JavaScript 302ms, C 344ms, C++ 829ms, Haskell 1382ms, Java 2747ms. Images 6.48 GB against 312 GB free. **C# dropped** — the only language needing a project scaffold rather than a loose file; it failed three runs for three unrelated scaffold reasons while the rest worked. Highlighting for C# is unaffected. Full numbers and conclusions in plan §6.1. Host/backend decisions: gVisor directly on the host, OCI only. Contention with the Minecraft server is untested — numbers assume it stopped |
| [x] | Slice 4 - Durable jobs and first execution integration | Done 2026-09-25, **locally** — not yet deployed or run under real gVisor. `code_jobs` queue (migration `0023`) with leases, attempt tokens and advisory-locked admission/claiming; `/api/code/*` user routes (cookie, cross-site guarded, allowlist + `canEdit`) and worker routes (bearer token only, never a cookie); host-side `runner/worker.mjs` passing argv straight to Docker with no shell; Run/Stop panel in the editor. Exit checks: Python and JS end to end, restart (hard-killed worker mid-job — sandbox stopped itself via the in-container backstop, job became `infrastructure_error`, restart reaped it without re-running), deduplication, revocation (ban takes effect next request), timeout, result expiry and cleanup all pass. Native formatters and a stdin field moved to slice 5: the API and runner support both, the editor does not surface them yet |
| [x] | Slice 5 - Complete compiled-language support | Done 2026-09-25, **locally** — not yet deployed or run under gVisor. Profiles `java-21`, `ghc-9.6`, `gcc-14-c`, `gcc-14-cpp` in `server/code-runtime.ts` with warnings on and pinned formatter argv; Format routes Ruff/google-java-format/Ormolu/clang-format languages to the runner; an **Input** toggle gives a block private stdin. 53 end-to-end checks against a real worker (51 first pass, 2 cold-cache timing failures passed 3/3 on retry; Java run limit then raised to 10s and not re-run). **Still open**: a browser pass of the Input box and runner Format, and `npm run build` — both skipped on the laptop for disk/RAM, to be done on the mini-PC. C# is out of scope as of 2026-09-24 |
| [x] | Follow-up - Runner deploy automation, admin run grant, code-block UI | Done 2026-09-25 after slices 4-5 ran under gVisor on the mini-PC (Python, Haskell). `vault-runner` compose service recreated by every deploy when `CODE_EXECUTION_ENABLED=true`; `runner/build-images.sh` skips unchanged images; per-user grant `users.code_execution_allowed` (migration `0024`) toggled from Admin → Users, replacing `CODE_EXECUTION_USER_IDS`; phase timings in the output panel; toolbar, idle-block corner ▶ and label, and block styling redesigned. The runner container itself is untested until the first deploy. **2026-11-28:** it never started on any deploy (base-image entrypoint turned `node worker.mjs` into `docker node worker.mjs`); fixed with an explicit `ENTRYPOINT`, and the deploy's stay-up check now catches a restart loop |
| [ ] | Slice 6 - Deployment, scaling verification, and guides | Two-worker scheduling test, bounded queue, failure recovery, image updates and operating notes |

## Phase 25 - Extension SDK and Host

Plan: `docs/23_EXTENSION_SDK_PLAN.md` (2026-09-26). **Complete 2026-09-28**: slices 0-7 implemented.

| Status | Task | Notes |
|---|---|---|
| [x] | Settle the extension API | Done 2026-09-26: four entry points per extension (manifest, render, editor, server), content-driven rendering vs enablement-driven authoring, directive/fence-only syntax, host services instead of `db`, lint-enforced import boundary. §16 decisions and §18 authoring experience (incl. playground) agreed |
| [x] | Slice 0 - Baseline bundle measurement | Done 2026-09-26. Doc page 833 KB gz, public page 455 KB gz, extension code ~22 KB gz. Unrendered client references **do** ship (Turbopack bundles them into the page entry), so render components need `next/dynamic`; numbers in plan §14 |
| [x] | Slice 1 - SDK skeleton and import boundary | Done 2026-09-26. `catalog.ts` split into `extensions/*/{manifest,server,state}.ts`; `lib/extension-api` (typed `defineManifest`/`defineServer`), `lib/extension-host`; generated registries + staleness check; contract test; two ESLint boundary rules with migration allowlists (7 core files, 4 extension entries). Verified: tsc, 622 tests, lint unchanged from baseline, production build |
| [x] | Slice 2 - Host runtime | Done 2026-09-26. `server/extension-runtime.ts` (`resolveViewerExtensions`, `resolveDocumentExtensions` → one `DocumentExtensions` prop), syntax-claim render set, visibility-filtered state prefetch, `loadRenderData` for calc/calendar/stickers (old `calendar-state`/`sticker-state` loaders deleted), `runExtensionActionAction` + `agent: false`, SDK hooks, `ExtensionHostProvider` in the workspace layout. Doc, public (x2), share and guide pages rewired. Verified: tsc, 643 tests, lint at baseline, build, production smoke test of public/guide pages. Embeds unchanged |
| [x] | Slice 3 - Calendar end to end | Done 2026-09-26. `extensions/calendar/` owns all calendar code (render/editor/server/state/lib/CalendarBlock); `ExtensionBlockHost` (lazy + Suspense + error boundary) renders blocks in Read and Live; generic `extensionBlock` live spec; editor modules drive toolbar/slash/palette; `ext:new`, `runCommand`/`createTestContext`, stronger contract test. Public page JS 443 → 208 KB gz. Verified: tsc, 657 tests, lint at baseline, clean build, Playwright hydration/lazy-load check |
| [x] | Authoring tooling after slice 3 | Done 2026-09-26. Playground `/dev/extensions/[id]` (dev only; Live/Read/Public/disabled panes from an in-memory store, generated settings panel, command buttons), fixtures + contract validation, `extensions/README.md`, `create-extension` skill. Verified with Playwright against the calendar fixture: visibility filtering, live settings, command insert, no console errors |
| [x] | Slice 4 - Stickers | Done 2026-09-26. Host overlays (`ExtensionOverlayLayer`/`ExtensionOverlaySurface`), `pickAsset`, session events; `extensions/stickers/` owns `StickerDisplay`, `StickerLayer`, editor commands and a fixture; stickers render read-only for every workspace reader. Verified: tsc, tests, lint at baseline, build, Playwright on the stickers and calendar playgrounds |
| [x] | Slice 5 - Dictionary | Done 2026-09-27. Link previews (`links.preview` → `ExtensionLinkHost` on read surfaces, `live-link-hover.ts` in Live), `openDialog`/`openLinkCompletion`/`openDocument` on the editor handle, `ctx.documents` (`server/extension-documents.ts`) replaces `definitions`; `extensions/dictionary/` owns render/editor/dialog; `server/definitions.ts` deleted; core lint allowlist empty. Verified: tsc, 685 tests, lint at baseline, clean build (public page 210 KB gz) |
| [x] | Slice 6 - Calc | Done 2026-09-28. Generic directive grammar in core (`lib/markdown/directive-blocks.ts`, `directives.ts`, `directive-occurrences.ts`), container/inline host rendering with a per-document `analyze` pre-pass (`ExtensionDocumentProvider`, `ExtensionInlineHost`), lazy `live` contributions and editor `completions`; FX/ISO data in core `lib/fx` behind `@/lib/extension-api/fx`; calc wholly in `extensions/calc/`; `legacy.ts` deleted; both lint allowlists empty. Verified: tsc, 685 tests, lint at baseline, clean build (public 212 KB, doc 817 KB gz), Playwright on the calc fixture |
| [x] | Slice 7 - Close-out | Done 2026-09-28. Compat layer removed (`compat.ts`, `lib/extensions/registry.ts`, `VaultExtension`); core reads manifests/server modules via `lib/extension-host`; action invariants asserted at load; surface-state server test; plan 12 §4/§10 superseded. Verified: tsc, 691 tests, lint at baseline, clean build |
| [x] | Follow-up: enforce declared state schemas on writes | Done 2026-12-02: `server/extension-state-schemas.ts` checks every write in `upsertDocumentExtensionStateForUser` (UI action and agent `document.state.set` alike) against the extension's declared state: exact key, else the key-less declaration; unknown extensions, undeclared keys, other versions and invalid shapes are refused; the stored version is the declared one |

---

## Phase 26 - Tasks, Agenda, and Inbox

Plan: `docs/24_TASKS_AND_AGENDA_PLAN.md` (2026-09-28). Slices 1-6 implemented and verified before the 2026-10-06 SDK merge; merged types, tests and build verified; browser regression pending.

| Status | Task | Notes |
|---|---|---|
| [x] | Record product decisions and architecture | 2026-09-28. Tasks are Markdown task lines with `:due[…]`/`:done[…]` directives and `[/]`/`[-]` states; the agenda is a singleton view over a lazily refreshed `document_tasks` index, never a document; one self-healing Inbox document for capture; personal scope (owned documents only); dated tasks + Inbox in the agenda, the rest in a Backlog; write-back through the collaboration layer. Assignment and shared-document scope deferred |
| [x] | Slice 1 - Parser, index, read-only panel | 2026-09-29. `lib/tasks/parse.ts` (remark structure + raw-line markers, 15 tests), `document_tasks` + `document_task_index` (migration `0025_romantic_firelord.sql`, applied locally), `server/tasks-data.ts` lazy refresh with the stamp kept as text (a JS Date drops Postgres microseconds and would force a reindex on every read), `getTaskAgendaAction`, `vault.tasks` (off by default), sidebar/mobile Tasks mode, `WorkspaceTasksPanel`, and jump-to-line (`lib/editor-jump-events.ts` + `components/markdown/editor-jump.ts`, 4 tests). `tsc` clean, 616 tests, lint at baseline. **Verified** against real Postgres (5 throwaway-data checks: owned/non-Bin scope, a document shared with the user excluded, no reindex of an unchanged document, reindex after edit with two concurrent refreshes, older text cannot overwrite a newer index) and in Chromium (14 checks: sections, time, undated excluded, inline Markdown, heading context, jump lands and flashes on screen, no URL parameter, jump from Read mode switches to Live, no page errors). The browser pass caught the jump highlight vanishing after ~60ms — a field added with `appendConfig` is dropped whenever the editor reconfigures — so `editorJumpHighlight` is now in `MarkdownEditor`'s extension list |
| [x] | Slice 2 - Write-back | 2026-09-29, verified 2026-09-30. `withLiveDocumentText` moved to `lib/collab-write.ts` with `origin` and `restorePoint` options (MCP callers unchanged); `lib/tasks/edit.ts` plans minimal line edits (marker character, `:done[today]` stamp/removal, `:due` replace/append/remove) and refuses a moved or ambiguous line (14 tests); `applyTaskChange` writes through the collab layer with no restore point and reindexes from the returned text; `updateTaskAction`; panel checkbox, per-task menu (Today, Tomorrow, Next week, Pick date, Clear date, In progress, Cancel), optimistic rows with per-document write queues; tasks done today stay listed. `tsc` clean, lint clean, 631 tests. **Verified** against the running collab server and Postgres (a tick lands with its stamp and survives an index refresh before the debounced store, a reschedule lands, a stale line is refused, the rest of the document is untouched, no `assistant` restore points) and in Chromium (tick and reschedule from the panel reach an open editor live, in ~100ms) |
| [x] | Slice 3 - Authoring | Done 2026-09-30. `lib/tasks/natural-date.ts` (today/tomorrow, weekdays, next <weekday>, next week, in N days/weeks, month-day either order rolling into next year, ISO, optional time; no numeric `10/2`; 9 tests). Live (`components/markdown/live-tasks.ts`): four-state boxes that toggle on click as one undo step without moving the cursor, `:due`/`:done` chips with relative and overdue labels whose click opens the native date picker, and an `@` date menu on task lines only. The `@` menu and the `:done` stamp on a click need the Tasks extension (`taskAuthoringEnabled` facet); rendering and plain toggling do not. Read: `lib/markdown/task-directives.ts` `remarkTasks` claims task dates as `<vault-task-date>` (clock-free absolute labels, since it also renders on the server) and turns `[/]`/`[-]` into checkbox items with `data-task-status`; calc's restore step now skips directives another plugin claimed. **Fixed a pre-existing Read-mode bug**: the task-item grid put every inline element (bold, links, and now chips) in its own row; `groupTaskItemChildren` wraps inline runs in `.vault-md-task-text`. Live chips needed `text-indent: 0` against the list hanging indent. Browser-verified (15 checks). 647 tests |
| [x] | Slice 4 - Inbox and capture | Done 2026-09-30. Inbox pointer in `vault.tasks` extension settings (`inboxDocumentId`), re-validated on every capture and recreated at the root when missing, binned or no longer owned (`resolveInboxDocument`); reading the agenda never creates one (`getInboxDocumentId`). `lib/tasks/capture.ts` takes a date only from the end of the text and only when unambiguous, via a new strict mode in `natural-date.ts` (full weekday names, no `tom`/`tod`), so "the cat sat" and "call Tom" stay text; `@` opts back into the loose forms. `captureTask`/`removeCapturedTask` write through the collab layer and reindex. The agenda now includes the Inbox's undated tasks (an Inbox section). Panel "Add task…" box; `/task <text>` in Ctrl+K (plus a `/ta` hint that fills `/task `); a new generic `WorkspaceToast` (`lib/workspace-toast.ts`) carries the confirmation and Undo, and a tasks-changed event refreshes an open panel. User guide `content/docs/extensions/tasks.md`, registered in `lib/repo-docs.test.ts`. Browser-verified (10 checks), 653 tests. Re-pointing the Inbox at another document from Settings is not built (no document-picker field type yet) |
| [x] | Slice 5 - Tasks page | Done 2026-09-30. `/tasks` route and `tasks` workspace page type (tab icon, palette `Open tasks`, panel link). `listTaskPageData` returns every open task plus tasks done today (capped at 2,000, flagged when truncated) with folder ids and document tags; the page filters and groups client-side through the pure, tested `lib/tasks/views.ts` (`groupAgenda`, `tasksByDay`, `dayCounts`, `groupBacklog`, `filterTasks` with subfolders). Views: Agenda (Overdue, one group per day with no horizon, Inbox), Week (seven Monday-start columns, HTML5 drag between days keeps the time), Month (density dots, overdue in red; a click opens the Agenda at that day, or at Overdue for a past day), Backlog (undated tasks outside the Inbox, by document). Filters: text, folder, tag. Keyboard: j/k, x, t, m, Enter, /, Escape. Right context panel (`TaskDetailPanel`, `getTaskDetail`): status, date and time, location, note, subtasks with progress and toggles, source lines. The per-task menu is now one shared `TaskActionsMenu` (reschedules keep the time of day). Browser-verified (20 checks), 661 tests |
| [x] | Slice 6 - Everywhere else | Done 2026-09-30. Home **Today** section (`HomeTodayTasks`, overdue + due today, tickable). Document side-panel **Tasks** section (`DocumentTasksSection`) fed by `listDocumentTasks`, which parses the document's saved text for anyone who can read it (the index only covers owned documents). `:::tasks{scope due status tag title}` query blocks: `lib/tasks/query.ts` (parser, `splitTaskQuerySegments` skipping fenced code, `matchesTaskQuery`, 9 tests), `TaskQueryBlock` mounted by `MarkdownDocument` as a new part kind and by a new Live-block spec whose widget re-renders only when the document's task lines change; `scope=doc` parses the document itself, `scope=all` fetches the viewer's own tasks and on public pages shows a note without fetching; `today` comes from `useSyncExternalStore` so the server render never guesses. Rows cannot render through MarkdownDocument (import cycle), so they show `plainTaskText`. New `lib/workspace-navigation.ts` bridge lets React roots inside CodeMirror widgets navigate through the workspace router. `/tasks` slash command. Subtask progress: Live `subtaskProgress` widget; Read `remarkTasks` second pass emitting `<vault-task-progress>` (sanitizer allowlist). Browser-verified (13 checks), 674 tests |
| [~] | Slice 7 - Agents and Calendar | 2026-10-06 code complete; SDK playground browser checks passed, signed-in agenda check pending. Four `vault.tasks` MCP actions use the owner-scoped index and live write path through a permission-gated SDK task service. Calendar's `listUpcomingTasks` includes Markdown tasks. A generic server SDK agenda contribution brings Calendar events into the sidebar and Tasks-page Agenda. Typecheck, changed-file lint, and 106 focused tests pass; full lint stays at the 26-issue baseline. Folder context added at merge (2026-10-06): `listTasks` returns `folderPath`/`path`/`heading` and filters by `folder` (id or path) and `text`; `addTask` accepts `documentId`. |
| [x] | Deferred follow-up - Re-point Inbox | 2026-10-06. Tasks settings now has a generic owned-document selector. The host loads active owned options and validates the chosen id again on save; capture still revalidates on every use. Clearing the selection makes the next capture create a fresh Inbox. |
| [~] | Deferred follow-up - Read-mode checkbox editing | 2026-10-06 code complete. Editors can tick task lines across render splits, including duplicates, loose/nested lists, same-document regions and inline asset embeds. `read-source.ts` matches original and transformed task sequences; wiki/directive splitters retain line offsets. The action checks live edit access and exact source text, stamps `:done` only when Tasks is enabled, and reindexes. Renderer/source-mapping tests cover editable/read-only surfaces, embedded-document isolation and asset groups, whose closing-fence transform now preserves following blank lines. Typecheck, changed-file lint, 64 focused tests and production build pass. Authenticated browser check pending. |
| [~] | Deferred follow-up - Daily note capture | 2026-10-06 code complete. Tasks settings can send quick captures to Inbox or a root-level date-titled note for the viewer's local day. First captures serialize on the owner row to reuse one note, explicit due dates stay intact, and undated captures receive `:due[today]` so they appear in the agenda. Typecheck, extension contract, guide and capture tests, changed-file lint and production build pass; authenticated browser check pending. |
| [~] | Deferred follow-up - Task priority | 2026-10-06 code complete. Portable `:priority[high/medium/low]` (one value), indexed with nullable priority by migration 0026 (applied locally; invalidates index stamps). Task menus/detail controls set or clear it through minimal live writes; badges in task lists and query blocks, Live/Read chips, and `setTaskPriority` SDK action. Equal dates/times sort by priority. Build/typecheck and changed-file lint pass; full lint remains at 26 issues. Full suite has 823 passes and one SDK import timeout; 63 contract checks pass separately. Signed-in browser check pending. |
| [~] | Deferred follow-up - Recurrence | 2026-10-06 code complete. `:repeat` presets and bounded custom `every`/`after` intervals; one future occurrence with month/year anchors, history and notes/checklists retained. Unfinished children move forward, old copies cancel, and the outer recurring checklist owns nested cadence. Live recurring completions use the serialized, permission-checked server path; shifted ordinals invalidate queued writes. Migration 0027 applied locally; repeat controls, badges and `setTaskRepeat` SDK action. Build/typecheck pass, full suite 839/839 and final focused checks 181/181; changed-file lint matches the editor baseline (six errors), and a real-Postgres lock/index check confirms one successor from competing requests. Live synchronization was simulated for that DB check. Authenticated browser verification remains. |

| [x] | Fix - Workspace task writes failing | 2026-10-15. Since 2026-10-06 every `updateTaskAction` call (tick, cancel, reschedule, priority, repeat from the sidebar, Tasks page, home Today and document panel) threw: the input union listed `priority`/`repeat` twice, and Zod 4 rejects duplicate discriminators on first parse, not at import. Schema moved to `lib/tasks/change-schema.ts` with a test parsing every variant. Browser-verified on `/tasks` |
| [x] | Polish - Delete tasks from the UI | 2026-10-15. Plan §5.5: "Delete task" in the task menu and right-click, `Delete`/`Backspace` on the Tasks page; removes the item with its note and subtasks; Undo toast reinserts it. Browser-verified (delete + Undo) |
| [x] | Second pass - live overlay, edit, bulk, move, capture, Done, agents | 2026-10-15. Plan §5.4–§6.3: editor overlay (tasks show while typing), one operation path (`runTaskOperationAction`: change/text/delete/move, bulk, Undo), shared `TaskRow`/menu, multi-select + bulk bar, Overdue "Move all to today", Move to document, Done view, `e`/`p`/`?` keys, quick-add dialog (`Mod-Alt-t`) with chip preview and `#` documents, tickable `:::tasks` rows, agent `setTaskText`/`deleteTask`/`moveTask`, notes in the change signature. See the 2026-10-15 changelog for verification |
| [x] | Polish - Live task sync | 2026-10-15. Plan §5.4: collab-server task signature → `pg_notify` → `/api/tasks/events` SSE → existing tasks-changed refetch. Verified with a headless collaborator edit (notice ~0.5s after flush; prose edits silent). Production SSE through Caddy/FRP not yet observed |

## Phase 27 - Performance and Resource Usage

Plan: `docs/25_PERFORMANCE_AND_RESOURCE_USAGE_PLAN.md` (2026-10-14). First implementation pass done and browser-verified locally; slice 4 done 2026-12-05; slice 0 baseline not started. Details and evidence in plan §7.

| Status | Task | Notes |
|---|---|---|
| [x] | Investigation and plan | 2026-10-14. Build/manifest entry sizes, synthetic wiki-map/task/editor timings, eight prioritized slices |
| [ ] | Slice 0 - Production-mode baseline | No authenticated trace, heap snapshot, query plan or deployed RSS sample yet; the local check used a ten-document corpus |
| [~] | Slice 1 - Data needed for the screen | 2026-10-14. Metadata-only shell DTOs, per-request memoized `getWorkspaceData`, SQL limits for public documents, wiki embed bodies pruned to what the page transcludes plus on-demand `?embed=` fetch. Remaining: server-side body reads for headings/anchors, context-panel data on open, bounded content search |
| [x] | Slice 2 - Settings and panels | 2026-10-14. Settings data via action on open and section code via client `import()` (`/workspace` entry 690 → 530 KiB gzip); hidden desktop panel copies not mounted below their breakpoint; collapsed panels defer refreshes; shared in-flight asset/agenda requests |
| [x] | Slice 3 - Runner idle backoff | 2026-10-14. 1s → 2s → 3s cap with jitter (`CODE_RUNNER_IDLE_MAX_MS`); not yet run against a live queue |
| [x] | Slice 4 - Editor analysis reuse | 2026-12-05. Live blocks cached per document/tree and mapped through edits that touch no block syntax (full scan otherwise, 3.5x cheaper); fence lines cached per tree; preview skip-lines reused; outline list memoized. 2,065 lines / 700 headings, dev: key-to-frame median ~60 → ~50 ms, p95 ~200 → ~60 ms. Checked against a fresh scan on 300,000 random states. Details in plan §9 |
| [~] | Slice 5 - Task refresh | 2026-10-14. Per-user coalesced `ensureTaskIndexFresh`; read path skips equal-stamp reindex before parsing (also fixes a stored-text-over-live-text race). Remaining: refresh budget, shared query-block snapshots |
| [~] | Slice 6 - Bounded lists and images | 2026-10-14. SQL asset summary for the sidebar; linear folder grouping. Remaining: thumbnails, pagination, conditional revalidation |
| [~] | Slice 7 - Resource bounds | 2026-10-14. Service worker caches versioned and bounded, private pages dropped on sign-out. Pool sizing done 2026-12-02 (`DATABASE_POOL_MAX`, default 4, capped at 20). Remaining: asset-cleanup paging, uploads, MCP search, collab persistence, extension startup, packaging |
| [x] | Tab and document navigation pass | 2026-12-02. Measured on local production builds (docs/25 §8): editor reconfigure-per-render removed, 120 ms document fade, optimistic active tab and Files rows, client-side Read-mode links, main DB pool `DATABASE_POOL_MAX` (default 4). Tab switch 304 → 140 ms, TBT 267 → 17 ms. Left: second `EditorView` on collab swap, wiki-map pruning |

## Phase 28 - Media Library, Folders, Bin and Share Links

Plan: `docs/26_MEDIA_LIBRARY_AND_FOLDERS_PLAN.md` (2026-11-23). Separate media folder tree, view formats and a viewer, thumbnails and video, anyone-with-the-link share pages, and a 30-day Bin.

| Status | Task | Notes |
|---|---|---|
| [x] | Plan and decisions | 2026-11-23. Separate media tree (not mixed with document folders); share links are anyone-with-the-link, revocable, optional expiry, download toggle; Bin is a `trashed` status, 30 days, counted against quota |
| [x] | Slice 1 - Bin | 2026-11-23. `trashed` status + `assets.trashed_at` (migration 0032, applied locally), restore/delete forever/Empty Bin/bulk APIs, 30-day purge in daily maintenance, `/assets?view=bin`, Move to Bin with Undo. Verified with unit, real-Postgres integration and Chromium checks; not yet run against real R2 |
| [x] | Slice 2 - Thumbnails and display renditions | 2026-11-23. `sharp` WebP thumb/display renditions (EXIF-oriented, metadata stripped), migration 0033 (applied locally), upload-time + lazy + daily backfill rendering, sweep- and reconcile-aware versioned keys, all asset grids switched over. Verified with unit, real-Postgres and Chromium (local MinIO) checks and in the production image; not yet run against real R2 |
| [x] | Slice 3 - Folders | 2026-11-23. `asset_folders` (migration 0034, applied locally), advisory-locked tree mutations, eager marked subtree binning with exact restore, folder routes + all-or-nothing moves, breadcrumbs, tiles, Move to… dialog, drag-and-drop, folder uploads (camera `DCIM`), cross-folder search, Bin folders, side-panel tree. Verified with unit, real-Postgres and Chromium (local MinIO) checks; not yet run against real R2 |
| [x] | Slice 4 - View formats, selection, viewer, pagination | 2026-11-23. Masonry/grid/list/details (saved per user), selection + bulk bar + Selection panel, full-screen viewer (`?open=`), EXIF date taken (migration 0035, applied locally), progressive rendering instead of server pagination (plan §7). Verified with unit, real-Postgres and Chromium (local MinIO) checks |
| [x] | Slice 5 - Video | 2026-11-23. `video` kind and cap (migration 0036), inline playback, browser-captured posters with viewer self-healing, badges/filters. Verified with unit, real-Postgres and Chromium (local MinIO, in-browser WebM) checks |
| [x] | Slice 6 - Share links and `/s/<token>` | 2026-11-23. `asset_share_links` (migration 0037), derived HMAC tokens, owner dialog, public page with subtree browsing and viewer, streamed zip, downloads-off rules. Verified with unit, real-Postgres and cookie-less Chromium checks |
| [x] | Share page polish and bulk downloads | 2026-11-29. Selection + bulk bar on `/s/<token>` (one-by-one downloads with progress, or a selection zip via `POST` zip route), per-file/per-subfolder downloads, single-file Download button, phone crumbs and long-press, progressive rendering, search, friendly zip errors (`303` + `?zip=`). Library selection gets Download (bar, menu, Details, `D`). Typecheck, lint baseline, unit tests; integration test added but needs `TEST_DATABASE_URL`; browser pass pending |
| [x] | Incident response: storage cleanup safeguards and Restore missing files | 2026-12-02. A production build run locally with the production R2 credentials let its scheduled cleanup delete all 287 objects in the live bucket (records survived). The cleanup no longer deletes unreferenced files automatically, is opt-in (`ASSET_MAINTENANCE=on`, production compose only) and refuses to touch storage unless the bucket's deployment marker matches the database (migration 0042); manual orphan deletion is a capped, reviewed admin action. Local development moved to a SeaweedFS `storage` container. Restore missing files lets each owner re-upload originals under the existing records. Owner restoring from local copies |
| [x] | Slice 7 - Hardening | 2026-11-23. DB suites for every slice, rate limits, user guide done. Media-library Playwright specs added 2026-12-02 (`e2e/media-library.spec.ts`: upload with renditions, Details rename/tags, folders, Bin restore and delete forever with bucket checks, a multipart upload; local SeaweedFS bucket via `e2e/support/storage.ts`); real R2 has been exercised in production (uploads, Restore missing files). Remaining: a shared rate-limit store if Vault ever runs more than one instance |

## Phase 29 - Desktop App (Windows)

Plan: `docs/27_DESKTOP_APP_PLAN.md` (2026-12-01). A Tauri v2 shell that loads the live site: merged title bar, browser sign-in, hide to tray, global quick capture, seamless downloads, launch at login. Windows only, owner only, unsigned at first.

| Status | Task | Notes |
|---|---|---|
| [x] | Plan and decisions | 2026-12-01. Agreed with the owner: Tauri v2 shell on the live site, Windows only, owner only and unsigned at first, merged title bar, hide to tray, browser sign-in over `vault://`, a separate quick-capture popup on Ctrl+Alt+Space, seamless downloads, launch at login, reopen closed tab |
| [x] | Slice 1 - Shell | 2026-12-01. Tauri 2.13 shell in `desktop/` (splash and offline screen, loads the live site, navigation guard, single instance, window state, `VaultDesktop/<v>` User-Agent suffix, `data-desktop` on `<html>`, one command `app_info`); web side `lib/desktop/detect.ts` and `bridge.ts` with 18 tests; ignore rules. Verified against production over the WebView2 debugging port (UA, marker, IPC, ungranted commands rejected, external navigation leaves the app, offline screen, single instance, window state) and in a release build (ignores `VAULT_DESKTOP_URL`, grants localhost nothing). 15 Rust tests. Awaiting the owner's look |
| [x] | Slice 2 - Sign-in | 2026-12-01. `/desktop/connect` consent page, `/api/desktop/session` exchange (single-use, PKCE-bound, 60 s HMAC code; migration 0041 `desktop_login_code_uses`), `sign_in_start` and `vault://` deep-link handling in the shell, desktop login page with one browser-sign-in button, in-webview provider hosts removed. Review found and closed a login-CSRF hole (exchange requires `Sec-Fetch-Site: none`; never replaces another user's session) and an open redirect in the old `/login` return-URL check. 58 unit/DB tests, 9 Playwright specs, and an end-to-end run in the real debug shell against the local stack (20 checks). Not yet run: a release build, the installer |
| [x] | Slice 3 - Title bar and app manners | 2026-12-01. Undecorated window; caption buttons merged into the workspace tab strip; a 32 px fallback bar on pages without tabs; `window_*` commands and `window-state` event; desktop default shortcuts (Ctrl+W, Ctrl+T, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Shift+T; Alt+W kept) with a per-platform resolver; reopen closed tab (also in the palette); no-select chrome, default cursors, no overscroll, browser context menu suppressed outside content. Shell fixes: lone-Alt freeze, stale-drag lockout, `data-desktop` kept alive. 15 Playwright specs with a stubbed shell plus real-shell checks (maximize/restore through the buttons, all shortcuts). Snap layouts on hover (Win+Z) is opt-in, off by default (owner's decision 2026-12-01) |
| [x] | Slice 4 - Tray and startup | 2026-12-01. Settings store and commands, tray icon and menu, close-to-tray with a one-time notification, launch at login (`--hidden`), Settings → Desktop app page (close behaviour, open at login, capture shortcut recorder, snap layouts on hover, About and update check). Verified in the debug shell: settings round trip through the real UI, hide/show via second launch, tray menu, real Run entry toggled and removed |
| [x] | Slice 5 - Quick capture | 2026-12-01. Global hotkey, the `capture` popup window with its own capability, `/desktop/capture` (signed out / Tasks off / capture UI), `capture-saved` refresh. Verified with real input in the debug shell (hotkey → field focused → Enter saves → popup hides → main window notified; correct monitor and size at 150% and 100% scaling). The default Ctrl+Alt+Space is taken on the owner's machine: tested with Ctrl+Alt+K |
| [x] | Slice 6 - Downloads | 2026-12-01. Native downloads to the Downloads folder (five ways the site downloads, including blob and form-POST zip), unique sanitized names, no browser prompt, `download_reveal`, toasts on every page (the toast renderer moved to the root layout). Verified in the debug shell over raw CDP |
| [x] | Slice 7 - Release and updates | 2026-12-01. Updater plugin and commands, release workflow (draft release from a `desktop-v*` tag), user guide page `content/docs/getting-started/desktop-app.md`. `update_check` verified against the real endpoint ("No published release was found yet") and a local manifest. **Released 2026-12-01**: `TAURI_SIGNING_PRIVATE_KEY` added to the repo secrets, tag `desktop-v0.1.0` built by the workflow on its first run, release "Vault for Windows 0.1.0" published with the installer, `.sig` and `latest.json`; the endpoint serves 0.1.0 and the app's `update_check` reads it ("up to date"). Exercised for real on 2026-12-02: the installer ran, and installed apps updated 0.1.0 → 0.1.1 → 0.1.2 → 0.1.3 the launch-check way and 0.1.3 → 0.1.4 through the background download ("Vault 0.1.4 is ready" → Restart to update). See CHANGELOG 2026-12-02 |

---

## Phase 30 - Live Updates

Plan: `docs/29_LIVE_UPDATES_PLAN.md` (2026-12-05). One event bus (Postgres `vault_events` → `/api/events` SSE → client bus → TanStack Query), id-only notices, granular refetch.

| Status | Task | Notes |
|---|---|---|
| [x] | Step 1 - Server bus | 2026-12-05. `server/live-events.ts`, `server/live-audience.ts`, `lib/live/wire.ts`, `/api/events`; tasks moved onto it; collab server publishes `tasks` and throttled `docs`; old task-only pipe removed. Integration-tested against Postgres. |
| [x] | Step 2 - Client bus and query layer | 2026-12-05. `lib/live/bus.ts`, bindings, `LiveProvider` (TanStack Query v5); asset and task window events routed through the bus. |
| [x] | Step 3 - Live file tree | 2026-12-05. Publishes from every document/folder/share/group write (revocations pass the pre-write audience), `/api/workspace/tree` + `/items`, normalized tree cache, `router.refresh()` gone from tree writes, live background-tab titles. |
| [x] | Step 4 - Live assets | 2026-12-05. Every asset write publishes to its owner (`server/asset-live.ts`); panel, library and Bin on TanStack Query. |
| [x] | Step 5 - Friends, settings, public gallery | 2026-12-05. `friends`/`settings` notices, settings applied in other tabs (theme, keybindings, extensions, forms), live public-document list in the gallery/search panels and `/gallery`. |
| [x] | Browser check and e2e | `npm run test:e2e`: 107 passed, 1 skipped. New `e2e/live-updates.spec.ts` (3 tests): tree create/rename/delete, share and revoke reaching a second user, no fetch for a notice outside the audience. |
| [x] | Follow-ups | 2026-12-06, plan §5: live friend pickers, asset library view prefs follow other tabs, `styles` topic carries snippet CSS to every reader, `settings` notices name the setting (tree refetches only for pins and Bin retention), tier edits notify their users, folder version guard. `npm run test:e2e`: 111 passed, 1 skipped (new: a reader receives a snippet live). Open: public pages have no stream. |

---

## Phase 31 - Agent Knowledge Base

Plan: `docs/30_AGENT_KNOWLEDGE_BASE_PLAN.md` (2026-12-06). A `.kb` folder in the user's vault that every agent reads and writes through MCP.

| Status | Task | Notes |
|---|---|---|
| [x] | Step 1 - Pilot content | 2026-12-06. Created through the MCP tools in the user's vault: README (rules), Index, Capture, a profile, eight hubs. |
| [x] | Step 2 - Hidden folders | 2026-12-06. Dot folders left out of new tab Recent, new tab search and Ctrl+K search (`lib/folder-paths.ts`). Deployed. |
| [x] | Step 3 - MCP onboarding | 2026-12-06. "Knowledge base" paragraph leads `lib/mcp/instructions.ts` and names `get_context`. |
| [x] | Step 4 - Links in reads | 2026-12-06. `links` in `read_document` and `get_outline` (`lib/mcp/document-links.ts`). |
| [x] | Step 5 - One-call context | 2026-12-06. `get_context` (`lib/mcp/knowledge-base.ts`). |
| [x] | Step 6 - Gardener | 2026-12-06. Cloud scheduled task following the `.kb/Gardener runbook` note; first run succeeded. |
| [x] | Step 7 - Better search | 2026-12-06. Ranked `search_documents` (`rankDocuments`). Semantic search parked. |
| [x] | Steps 8-9 - Write-back habit, project setup pattern | 2026-12-06. `update-docs` step 6; `.kb/patterns/New project setup` (proposed, not reviewed by the user). |
| [ ] | Confirm in real use | A fresh claude.ai chat calls `get_context` unprompted; agents write back without being told. |

---

## Live Mode UX Pass

| Status | Task | Notes |
|---|---|---|
| [x] | Board feel pass and Live leftovers | 2026-11-30. Boards: quick-add syntax with preview, header filter (dims, `/`, tag chips), keyboard focus/moves, inline rename, collapsible lanes (per viewer), on-card subtasks, completion flourish, key hints, sheet tag editing, site-path covers. Live: Shift+arrows around links, phone-composition guard beside selected blocks. Dev server first compile ~12.5 GB → ~3.6 GB (no `lucide-react/dynamic`). Browser suite `npm run test:e2e` (30 specs, desktop + phone) |
| [x] | Live mode bug pass from the Vault TODO | 2026-11-30, browser-verified with Playwright (desktop and touch): link caret/typing/Backspace rules, block handle `+`, slash ranking, blank-line paragraphs beside selected blocks, block click/double-click/tap, `| - |` tables, collab token refresh and reconnect, early typing kept across the collab swap, per-tab scroll and caret memory. Known gap: Shift+←/→ across a link reveals its source |
| [x] | Rendered by default, source on intent | 2026-11-27, browser-verified with Playwright (layout stable across clicks, arrows, drag and scroll): whole-document image blocks with reserved size, reveal points (`liveRevealField`), object selection + toolbar, link toolbar, block keyboard semantics, heading/list styling kept while editing. Typecheck, 16 new tests, changed-file lint at baseline. Follow-ups: a constant ~10 px heightmap rounding gap remains near the top of a long test doc; possibly inline emphasis/math under the same rule, inline image chips, table cell editing without source |

---

## Bugs / Issues

| Status | Issue | Priority | Notes |
|---|---|---:|---|
| [x] | Command palette arrow keys didn't scroll the results container | Med | Fixed 2026-07-10: keyboard-driven selection now `scrollIntoView({ block: "nearest" })`s the selected row; mouse-hover selection intentionally never scrolls |
| [x] | React hydration mismatch on every workspace page load | Low | Fixed 2026-09-24: dnd-kit derived `aria-describedby` from a module-level counter that restarts in the browser but not in the server process, so every `SortableTab` hydrated mismatched. An explicit `id` on `DndContext` makes it deterministic. Verified across three routes |
| [ ] |  |  |  |

---

## Decisions Log

| Date | Decision | Reason |
|---|---|---|
| 2026-05-26 | Use Next.js App Router | One deployable app, strong resume value |
| 2026-05-26 | Use Postgres | Reliable, self-hostable, strong data model |
| 2026-05-26 | Use Drizzle | SQL-like, lightweight, good for showing DB skill |
| 2026-05-26 | Delay Yjs until post-MVP | Avoid drowning in collaboration complexity |
| 2026-07-11 | Command palette: `/` for commands/navigation, plain text for content search only | Injecting section-navigation commands into content search conflated "find content" with "go to a section" and confused testing; VS Code–style separation is clearer. Don't re-add nav commands to search mode |
| 2026-07-23 | PWA service worker is network-first for HTML, cache-first only for fingerprinted assets | Keeps the installed PWA from ever showing a stale build — new deploys appear immediately — while still satisfying installability and offering offline fallback. Do not precache HTML/navigations |
| 2026-09-08 | Inline extensions use the `:name[…]{attrs}` directive form, never a sigil inside inline code | Inline code is Markdown's escape hatch, so any marker placed inside it is a heuristic on the one node type that means "do not interpret this" — `` `x = 5` `` in a doc about the feature would evaluate itself. A directive is a different mdast node, so immunity is structural rather than a tuned false-positive rate. Also matches the existing `:::calendar{id=…}` block family. See `docs/19_CALC_EXTENSION_PLAN.md` |
| 2026-09-08 | `:calc` conversion is display-only and never rewrites the Markdown | The authored amount stays the source of truth, so swapping currency back is free and no exchange rate is silently frozen into document text where it becomes wrong later without provenance. Display currency belongs in `document_extension_states` |
| 2026-09-08 | `:calc` is an expression grammar with no user-defined functions | The risk was never the parser, it is scope creep: once authors can define abstractions, a note app contains a language runtime. Named values only; a document needing more needs a code block |
| 2026-09-08 | Always slice a directive's expression from raw source via `node.position` | Directive content between `[…]` is parsed as inline Markdown, so `:calc[a * b * c]` pairs the asterisks into emphasis before the evaluator sees them. Reading `node.children` silently corrupts expressions |
| 2026-09-09 | The calc operand menu filters by grammar position, not by typing everything into one list | Offering all 160-odd ISO codes beside every bound name at every cursor is noise, and most of those options would not parse where they sat. The grammar already disambiguates — uppercase is money, lowercase is an identifier — so after `in`/`to` or a bare amount the menu shows currencies only, and elsewhere shows names + functions with currencies added once the token turns uppercase. Don't "simplify" this back to one undifferentiated list |
| 2026-09-09 | The `:::` menu is the slash items re-reached by a different trigger, not a second registry | `:::cal` and `/calcblock` run the *same* item and therefore insert identical markdown; a parallel list of directive blocks would drift the first time one side gained an option. Membership is a declared `directive?: string`, not sniffed from `insert.markdown`, because a contribution's markdown may be a factory that mints a fresh calendar id when called |

---

## MVP Release Checklist

| Status | Requirement |
|---|---|
| [x] | Production domain loads |
| [x] | OAuth production callback works |
| [x] | Private documents are private |
| [x] | Shared docs work |
| [x] | Viewer/editor roles work |
| [x] | Public notes work |
| [x] | Database survives container restart |
| [x] | Backup script tested |
| [x] | README has architecture diagram |
| [x] | Resume bullets drafted |

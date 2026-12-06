# Vault — Project Knowledge

The living map of the **actual current codebase**: what exists, where it is,
how it works, and what not to break. Planning docs (`docs/NN_*.md`) describe
intent; this file describes reality, and wins when they disagree. The dated
history is in `docs/CHANGELOG.md`.

**Do not read this file whole** (it is ~230 KB). Read §1, §18, and the numbered
section for the area you are touching; find things with search.

---

## 1. Current Status Snapshot

Last updated: 2026-12-06

Vault is live at `https://vault.ems-place.com`. A push to `master` that touches
app code deploys automatically (GitHub Actions on the mini-PC, §14). The
original MVP (auth, private documents, sharing, public notes, deployment,
real-time collaboration) shipped long ago; work now proceeds by feature area,
each with a numbered plan and a tracker phase in `docs/01_PROGRESS_TRACKER.md`.

What exists: Markdown documents edited in CodeMirror 6 (Read / Live / Source)
with Yjs/Hocuspocus collaboration; GitHub and Google sign-in (Auth.js);
server-side permission helpers; direct, link and public sharing; friends; admin
moderation and official docs; a `/workspace` shell with tabs and panels;
private-by-default R2 assets grown into a media library with folders, a Bin and
share links (`/s/<token>`); an extension SDK (`extensions/`: calendar,
stickers, dictionary, calc); tasks, an agenda and Markdown boards; code blocks
with gVisor-sandboxed execution; an MCP server with its own OAuth authorization
server; the Den embed bridge; user CSS snippets; and a PWA shell.

Open work by area (tracker phase → plan):

| Area | Phase / plan | State |
|---|---|---|
| Media library, folders, Bin, share links | 28 / `26_MEDIA_LIBRARY_AND_FOLDERS_PLAN.md` | All slices implemented and deployed; Slice 7 hardening leaves Playwright media specs |
| Performance and resource usage | 27 / `25_PERFORMANCE_AND_RESOURCE_USAGE_PLAN.md` | First pass implemented; tab/navigation pass measured on local production builds 2026-12-02 (§8 of the plan); editor analysis (slice 4) not started |
| Tasks, agenda, inbox | 26 / `24_TASKS_AND_AGENDA_PLAN.md` | Slices 1-7 implemented; authenticated browser regression pending; boards had a feel pass 2026-11-30 |
| Code blocks and execution | 24 / `22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` | Slices 1-5 run in production under gVisor, every language confirmed 2026-11-30; slice 6 (two-worker test, guides) left |
| Dictionary and definitions | 21 / `20_…`, `21_DEFINITION_AUTHORING_AND_PREVIEWS_PLAN.md` | Original slices implemented; the plan-21 authoring/preview follow-up is proposed |
| MCP integration | 15 / `15_MCP_INTEGRATION_PLAN.md` | Phases 1-4 implemented (Phase 4 finished 2026-12-02: per-grant rate limits, consent screen, call logs, Settings → Connected apps); read-while-hot remains an open item |
| Den embed bridge | 20 / `DEN_EMBED_BRIDGE.md` | §A-§C implemented; not yet exercised against a real Den client |
| Desktop app (Windows) | 29 / `27_DESKTOP_APP_PLAN.md` | All seven slices implemented and deployed 2026-12-01; `desktop-v0.1.0` released on GitHub. Left: try the installer, test a real update with 0.1.1. The updater's private key lives outside the repo (`~/.tauri/vault-desktop-updater.key`) and in the `TAURI_SIGNING_PRIVATE_KEY` repo secret; losing it means installed apps can no longer be updated |
| Settings, extension browser, CSS snippets, PWA | 13, 17, 19, 22 | Mostly done; see each phase's `[~]` rows |
| Live updates (one event bus) | 30 / `29_LIVE_UPDATES_PLAN.md` | Steps 1-5 deployed 2026-12-06; follow-ups done 2026-12-06 (public pages have no stream) |
| Agent knowledge base (`.kb`) | 31 / `30_AGENT_KNOWLEDGE_BASE_PLAN.md` | All plan steps implemented 2026-12-06: pilot content, hidden dot folders, `get_context`, links in MCP reads, ranked search, the scheduled gardener, the write-back step. Left: confirm in real chats that agents call `get_context` and write back unprompted |

§19 lists the next tasks in order.

## 2. Tech Stack Actually Used

Update this as dependencies are added.

```txt
Frontend:
  - Next.js 16 App Router
  - React 19
  - TypeScript
  - Tailwind CSS v4
  - shadcn/ui
  - @dnd-kit/core + sortable + modifiers + utilities (workspace tab reorder DnD)
  - @tanstack/react-query v5 (live client caches: file tree, assets, public documents; docs/29)

Backend:
  - Next.js Route Handlers

Database:
  - PostgreSQL 16 via Docker Compose

ORM:
  - Drizzle ORM with schema and migrations

Auth:
  - Auth.js / NextAuth v5 beta
  - GitHub OAuth provider configured
  - Google OAuth provider configured
  - Drizzle adapter with database sessions
  - First-run profile completion for username/nickname

Editor:
  - CodeMirror Markdown editor on document pages
  - Markdown text stored in `documents.markdown`
  - Debounced autosave plus manual save

Code blocks:
  - `highlight.js` + `lowlight` render fence highlighting on every read surface
  - `@codemirror/lang-{javascript,python,java,cpp,json,html,css,yaml,sql}` and `@codemirror/legacy-modes` supply Live-mode grammars, loaded lazily per language
  - `@lezer/highlight`'s `classHighlighter` emits the `tok-*` classes the editor theme colors
  - `prettier` standalone formats JS/TS/JSX/TSX, JSON, HTML, CSS, and YAML inside a module web worker, only when the author clicks Format

Realtime collaboration:
  - Yjs + Hocuspocus service for owner/editor Markdown live editing
  - CodeMirror remote cursor/selection awareness through `y-codemirror.next`
  - Markdown `Y.Text` persistence back to `documents.markdown`

Object storage:
  - Private Cloudflare R2 storage for uploaded assets
  - `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, and `file-type` dependencies are installed
  - `lib/storage/r2.ts` is server-only, lazily validates R2 env values, and exposes put/get/head/delete plus multipart (create/presign part/list parts/complete/abort) helpers
  - `POST /api/assets` uploads validated bytes in one request (files up to `ASSET_LIMITS.directUploadThresholdBytes`, 32 MiB) to private R2 and stores asset metadata in Postgres
  - Larger files upload directly from the browser to R2 in parts (`server/asset-uploads.ts`): `POST /api/assets/uploads` (metadata + first 64 KiB, sniffed before anything is sent; reserves quota, creates a pending asset and an `asset_uploads` row), `POST /api/assets/uploads/[uploadId]/parts` (presigned part PUT URLs, 30 min, owner only), `POST /api/assets/uploads/[uploadId]/complete` (verifies part layout, stored size, and re-sniffs the stored object before marking it ready), `DELETE /api/assets/uploads/[uploadId]` (abort + release quota). Client: `lib/asset-upload-client.ts` (path choice, 4 parallel parts, retries, XHR progress) behind `components/assets/useAssetUploads.ts` + `UploadProgressList.tsx`, used by `/assets` and the Markdown editor
  - `/api/assets/[assetId]` supports owner metadata reads, metadata/visibility updates, and soft delete
  - `/api/assets/[assetId]/content` streams bytes through Vault permission checks, including byte Range responses; raw R2 URLs are not inserted into Markdown
  - Document publish UI warns owners when linked private embeds will be hidden from anonymous public readers

Deployment:
  - Production Docker/Compose scaffolding
  - GitHub Actions workflow targeting a self-hosted mini-PC runner
  - Separate `vault-collab` container scaffold

Testing / UI verification:
  - `@playwright/test` dev dependency for local browser smoke tests and screenshots
```

Notes:

```txt
- `next.config.ts` enables standalone output for the future production Dockerfile.
- `shadcn@4.8.0` initialized with the default Base/Nova preset, which uses Base UI primitives. Its Button does not support `asChild`; use `buttonVariants()` for styled links.
- Theme behavior is dark-first and switchable. `components/theme-provider.tsx` owns localStorage-backed named themes using the `theme` key, applies `data-theme`, and keeps `.dark` compatibility for dark-like themes; workspace routes mirror the signed-in server preference back to localStorage for first paint.
- Auth uses `next-auth@5.0.0-beta.31` because the current App Router API exposes `auth`, `handlers`, `signIn`, and `signOut` from the root `auth.ts`.
```

---

## 3. Repo Structure

Current important directories/files:

```txt
vault/
  app/
    api/auth/[...nextauth]/
    api/health/
    api/me/
    api/embed/
      documents/
        [id]/metadata/
        [id]/rendered/
        [id]/content/
      groups/
        [id]/members/[vaultUserId]/
      editor-session/
    embed/editor/[docId]/
    dashboard/
      admin/
      friends/
      settings/
    gallery/
    workspace/
    banned/
    terms/
    docs/
      guides/[slug]/
    docs/[docId]/
    healthz/
    login/
    privacy/
    public/[slug]/
    robots.txt
    share/[token]/
    sitemap.xml
  components/
    embed/
    markdown/
    theme-provider.tsx
    theme-toggle.tsx
    ui/
  db/
  lib/
    storage/
  server/
  docs/
  public/
  content/
  scripts/
  .github/workflows/
```

Add notes as real files appear:

| Path | Purpose |
|---|---|
| `app/` | Next.js routes |
| `app/robots.ts` | Generated `robots.txt`; allows public home/docs/guides/published-note routes and public asset content fetches while disallowing workspace, dashboard, asset-library, auth/onboarding, health, share-link, and general API crawling |
| `app/sitemap.ts` | Dynamic `sitemap.xml`; lists the homepage, official docs index, terms/privacy pages, published official guide pages, and user-published `/public/[slug]` documents only |
| `app/api/auth/[...nextauth]/route.ts` | Auth.js route handlers |
| `app/api/health/route.ts` | App/database health check route |
| `app/api/assets/route.ts` | Authenticated asset list/upload API; upload validates file signatures, reserves quota, writes private R2 bytes, stores metadata, and optionally links to a document. `POST` (upload) also accepts an embed session bearer token (`requireAssetUserFromRequest`) so the Den embed editor, which has no Vault session cookie, can upload; `GET` (list, workspace-only) is unchanged |
| `app/api/assets/completions/route.ts` | Authenticated editor autocomplete API for assets owned by the user or already linked to the current editable document; also accepts an embed session bearer token (`requireAssetUserFromRequest`) as a fallback identity source for the Den embed editor |
| `app/api/assets/[assetId]/route.ts` | Owner-only asset metadata reads, metadata updates, and public/private visibility updates. `DELETE` moves the asset to the Bin; `DELETE ?permanent=1` deletes it for good, only from the Bin |
| `app/api/assets/[assetId]/restore/route.ts` | `POST`: takes one of the owner's assets out of the Bin; 404 unless it is binned |
| `app/api/assets/bulk/route.ts` | `POST { action: trash\|restore\|delete, assetIds ≤500 }` (JSON only): one lifecycle action over many of the owner's assets; ids not in the action's source state are skipped, `affected` lists what changed |
| `app/api/assets/bin/route.ts` | `DELETE`: Empty Bin, returns `{ deleted, freedBytes }` |
| `lib/share-token.ts` | Media share tokens: link id + truncated HMAC-SHA256 under `AUTH_SECRET`, 44 URL-safe chars, canonical spelling enforced (unit-tested). Rotating `AUTH_SECRET` invalidates all media links |
| `server/asset-share-links.ts` | Share links: owner upsert/revoke/reset/badges, and the public side — `resolveShareToken` (revoked, expired, banned owner, binned target → null), `getAssetViaShare`/`isFolderInShare` (subtree boundary by walking up live folders), `listSharedFolder`, `listSharedSubtreeFiles` |
| `app/s/[token]/page.tsx`, `not-found.tsx`, `zip/route.ts` | The public, account-free share page (folder browsing with `?f=`, or one file), its uniform "link doesn't work" 404, and the streamed zips (yazl, stored, ZIP64): `GET` "Download all" for a folder or subfolder (named after it), `POST` (`f`, `ids`, ≤1,000) "Download selected as .zip" of live files directly in that folder (`listSharedFilesByIds`). Zip failures answer `303` back to the page with `?zip=busy\|large\|gone`, which it shows as a sentence (`lib/bulk-download.ts` `ZIP_NOTICES`) |
| `app/api/assets/share-links/route.ts`, `[linkId]/route.ts`, `[linkId]/reset/route.ts` | Owner share-link API: get, create/update (upsert), turn off, new link |
| `app/api/assets/[assetId]/poster/route.ts`, `lib/video-poster.ts`, `server/video-frames.ts` | Video posters: browser capture (upload time, or from the viewer's playing video), the owner-only endpoint that re-encodes them as renditions with clamped duration/size, and its `?generate=1` server fallback (ffmpeg/ffprobe) for codecs the browser can't decode |
| `components/assets/ShareLinkDialog.tsx`, `components/share/SharedMediaGallery.tsx` | The owner's Share dialog and the public gallery (reuses `MediaViewer` with `allowOriginals`). With downloads on, the gallery has selection (hover tick circles, Ctrl/Shift-click, phone long-press or Select; Esc, Ctrl+A, Back on a phone) and a bottom bar that downloads the selection file by file or as one zip, per-file download on tiles/rows, per-subfolder zips, and a Download button on single-file links; progressive rendering, name search from 24 files, phone "‹ Parent" crumb, "View only" badge when downloads are off |
| `lib/bulk-download.ts`, `components/assets/useBulkDownload.ts` | Several files downloaded one after another as separate files (`runSequentialDownloads`, 450 ms apart so none is dropped; unit-tested) behind a hook with progress and Stop. Used by the share page's selection bar and the library's (selection bar Download, "Download N files" in the selection menu and Details panel, `D`) |
| `lib/zip-names.ts` | Zip entry naming: folder paths, reserved characters, no escaping the zip, "(2)" for clashes |
| `lib/media-library.ts` | Pure browsing rules (unit-tested): view formats, sort orders incl. "taken", file-manager selection (`applySelectionClick` replace/toggle/range, `selectAll`, `pruneSelection`), viewer `stepIndex` |
| `lib/exif-date.ts` | Bounds-checked EXIF reader for "date taken" (`DateTimeOriginal` → `DateTimeDigitized` → `DateTime`), wall clock kept as UTC; tested on sharp-written files and garbage |
| `components/assets/MediaItemViews.tsx`, `MediaViewer.tsx` | The four list renderers (masonry, grid, list, details table with sortable headers) with selection circles, drag and progressive rendering; and the full-screen viewer |
| `lib/asset-folders.ts` | Pure media-folder rules (unit-tested): name normalisation, `uniqueFolderName`, tree walks (`folderPath`, `childFolders`, `descendantFolderIds`, `subtreeHeight`), `checkFolderMove` (cycles, depth 32, name clashes), `planFolderUpload` (dropped directory → folders + file targets, OS junk skipped), `parseMoveRequest` |
| `server/asset-folders.ts` | Media folder domain: create/rename/move/bin/restore/delete-forever under a per-user advisory lock, `requireLiveFolder` for upload routes, `listFoldersForUser`, `listBinFoldersForUser` (with counts/bytes), `emptyMediaBinForUser`, `purgeExpiredBinFolders` |
| `app/api/assets/folders/route.ts`, `folders/[folderId]/route.ts`, `folders/[folderId]/restore/route.ts`, `app/api/assets/move/route.ts` | Folder create (`onConflict: rename` for drops), rename, bin (`DELETE`) / delete forever (`?permanent=1`), restore, and all-or-nothing moves of assets and folders. JSON only |
| `components/assets/FolderTiles.tsx`, `FolderDialogs.tsx`, `folder-actions.ts`, `folder-drop.ts` | Folder tiles and breadcrumbs (drop targets, private drag type), New folder / Rename and Move to… dialogs, client folder actions with toasts/Undo, and dropped-directory traversal (`webkitGetAsEntry`, `webkitdirectory`) |
| `lib/asset-renditions.ts` | Pure rendition rules (unit-tested): `RENDITION_VERSION`, sizes, versioned keys `users/<owner>/renditions/<asset>/v<N>/<thumb\|display>.webp`, `needsRenditions`/`hasCurrentRenditions`, `isReferencedRenditionKey` (the orphan sweep's rule) |
| `server/asset-rendition-render.ts` | The `sharp` pipeline: decode once, EXIF-rotate, display then thumbnail from the display copy, WebP with all metadata stripped, animated GIF/WebP kept animated, pixel limit; throws `RenditionDecodeError` for permanent failures. Unit-tested on real images |
| `server/asset-renditions.ts` | Rendition generation: process-wide queue on `globalThis` (2 at once, de-duplicated per asset), `ensureRenditions` (storage errors reject and record nothing; decode errors record `failed`; a missing original records nothing; cleans up if the asset was deleted mid-render), `scheduleRenditionsAfterUpload` (Next `after()`), `backfillRenditions`, `deleteRenditionObjects` |
| `components/assets/RenditionImage.tsx` | Client image for renditions with a fallback (never the original), including a 404 that lands before hydration |
| `lib/asset-lifecycle.ts` | Pure asset lifecycle and Bin rules (unit-tested): allowed source statuses per action and actor (`transitionSources`), owner-only reads of binned assets (`readableStatusFor`), `STORED_ASSET_STATUSES`/`REFERENCED_ASSET_STATUSES`, purge cutoff and countdown helpers, bulk request parsing |
| `components/assets/AssetBinClient.tsx` | `/assets?view=bin`: binned assets in the masonry layout with "Deletes in N days", Restore and Delete forever per item, a details panel, and Empty Bin with the space it frees |
| `components/assets/asset-bin-actions.ts` | Client Bin actions through `/api/assets/bulk` and `/api/assets/bin` with toasts (Move to Bin has Undo) and `dispatchAssetsChanged` |
| `server/assets-bin.integration.test.ts` | Real-Postgres tests of the Bin (skipped unless `TEST_DATABASE_URL` is set): visibility while binned, restore, ownership, delete forever only from the Bin, interleaved deletes/restore never double-release quota, bounded purge, admin delete |
| `app/api/assets/[assetId]/link/route.ts` | Authenticated route that links an owned or already document-linked asset to the current editable document before editor insertion; also accepts an embed session bearer token (`requireAssetUserFromRequest`) as a fallback identity source |
| `app/api/assets/[assetId]/content/route.ts` | Permission-checked private asset content stream from R2 with `GET`, `HEAD`, and byte Range support; returns 404 for inaccessible private assets. Identity resolves via `getOptionalAssetUserForContentRequest`: Vault session cookie first, falling back to an embed session token in the `?embed=` query param (an `<img>` tag can't set headers) — the token supplies identity only, `getReadableAsset`'s permission check is unchanged and still runs against whichever id is resolved |
| `app/api/content/search/route.ts` | Authenticated Ctrl/Cmd+K content search API for readable docs, shared docs, owned assets, public content, and official guides using the shared metadata query parser |
| `app/api/content/like/route.ts` | Authenticated public document/asset like toggle API |
| `app/api/content/view/route.ts` | Public document/asset daily unique-ish view recording API |
| `app/dashboard/page.tsx` | Compatibility route that redirects to `/workspace` |
| `app/dashboard/admin/page.tsx` | Workspace-native admin-only user moderation page with user search, role changes, bans, and unbans |
| `app/dashboard/admin/docs/page.tsx` | Workspace-native admin-only official docs list/create page |
| `app/dashboard/admin/docs/[docId]/page.tsx` | Admin-only manual official docs editor |
| `app/dashboard/admin/tags/page.tsx` | Admin-only canonical tag management page for authoring tags, aliases, usage review, unused filtering, bulk safe orphan cleanup, and per-tag management |
| `app/dashboard/friends/page.tsx` | Workspace-native protected friend request/friend list page |
| `app/dashboard/settings/page.tsx` | Workspace-native protected settings route that opens the shared settings modal for direct navigation and OAuth/profile redirects |
| `app/banned/page.tsx` | Logged-in banned-account explanation and sign-out page |
| `app/terms/page.tsx` | Public Terms and Conditions route rendered from repo Markdown |
| `app/docs/page.tsx` | Official documentation index; signed-in users see it inside the workspace shell, anonymous users see the public docs layout |
| `app/docs/guides/[slug]/page.tsx` | Official documentation guide route; signed-in users see it inside the workspace shell, anonymous users see the public docs layout |
| `app/onboarding/page.tsx` | First-run profile completion page for username and nickname |
| `app/docs/[docId]/page.tsx` | Protected document edit/view route rendered inside the workspace shell with file browser tabs, an editor-first canvas, and a workspace right context panel for document actions; route-level permission checks and collaboration token creation remain server-side |
| `app/gallery/page.tsx` | Workspace gallery page that lists and searches public documents/assets with metadata-aware query parsing, public stats, and score/trending sort aliases |
| `app/assets/page.tsx` | Workspace asset library page (`app/(workspace)/assets/page.tsx`) for browsing owned uploads, editing metadata, copying embeds, and toggling public/private visibility; `?view=bin` renders the Bin instead |
| `app/healthz/route.ts` | Lightweight app-only health route |
| `app/login/page.tsx` | GitHub/Google OAuth sign-in page |
| `app/privacy/page.tsx` | Public Privacy Policy route rendered from repo Markdown |
| `app/public/[slug]/page.tsx` | Anonymous public read-only document route |
| `app/share/[token]/page.tsx` | Copyable document share-link route with read-only anonymous access and signed-in member edit handoff |
| `app/workspace/page.tsx` | Protected Obsidian-like workspace new-tab route with persistent tabs and file browser |
| `app/workspace/public/[slug]/page.tsx` | Protected workspace-native read-only view for published user documents opened from signed-in gallery/search surfaces |
| `app/api/users/search/route.ts` | Authenticated user search API for friend/profile lookup |
| `app/api/users/username-availability/route.ts` | Authenticated username validation/uniqueness API for settings |
| `app/api/me/route.ts` | Den embed bridge §A.1: bearer-authenticated (OAuth access token via `resolveAccessToken`, same store as `/api/mcp`) userinfo endpoint, `{ userId, name, image }` |
| `app/api/embed/documents/[id]/metadata/route.ts` | Den embed bridge §B.3: bearer-authenticated permission-checked document metadata, `{ id, title, ownerName, snippet, updatedAt, canEdit }`; unreadable/private → 404 |
| `app/api/embed/documents/[id]/rendered/route.ts` | Den embed bridge §B.4: bearer-authenticated sanitized read-mode HTML render via `renderToStaticMarkup(<MarkdownDocument/>)`, `{ html, assets }`; Node runtime; unreadable/private → 404 |
| `app/api/embed/editor-session/route.ts` | Den embed bridge §C.6: bearer-authenticated (acting user) `POST { documentId }` → `{ embedUrl }`; requires `canEditDocument`, rate-limited, mints a single-use boot token |
| `app/api/embed/documents/[id]/content/route.ts` | Den embed bridge cookie-fix follow-up: `POST { title, markdown? }` authenticated by a multi-use embed session bearer token (`lib/embed-session-token.ts`), rejecting a token whose `documentId` doesn't match the route param; re-runs `getDocumentAccess` and requires `canEdit` on every call (never inferred from the token); delegates to the shared `saveMarkdownDocumentCore`/`saveDocumentTitleCore` helpers in `server/documents.ts`; no access → 404, `Cache-Control: no-store` |
| `app/embed/editor/[docId]/page.tsx` | Den embed bridge §C.5: unshelled Live-mode `MarkdownEditor` portal for cross-origin framing from Den; resolves the acting user from a single-use `?boot=` token only (no Vault session cookie), re-derives role via `getDocumentAccess` at render time, shows a non-crashing "session expired"/"no longer editable" state instead of throwing. Also mints a multi-use embed session token (`createEmbedSessionToken`) once edit access is confirmed and passes it to `MarkdownEditor` as `embedSessionToken`, and threads it into `listAssetResolutionsForDocument` so the initial `assetLinks` URLs carry it |
| `app/api/embed/groups/route.ts` | Den embed bridge §C.9 (service bearer): `POST { name }` → `{ groupId }`, creates a group owned by the calling service |
| `app/api/embed/groups/[id]/members/route.ts` | Den embed bridge §C.9 (service bearer): `POST { vaultUserId }` → idempotent member add; 404 if the group doesn't exist, isn't owned by the calling service, or `vaultUserId` isn't a real user |
| `app/api/embed/groups/[id]/members/[vaultUserId]/route.ts` | Den embed bridge §C.9 (service bearer): `DELETE` → idempotent member removal; same group-ownership 404 rule |
| `app/api/embed/documents/route.ts` | Den embed bridge §C.10 (service bearer): `POST` — `{ title, groupId }` creates a group-owned document, `{ sourceDocumentId, groupId, title? }` clones one (read-checked against the service principal, copies `markdown` + `document_assets` grant rows unstripped) |
| `lib/service-tokens.ts` | Pure crypto for `service_tokens`: `vst_`-prefixed plaintext generation, SHA-256 hashing. Mirrors `lib/mcp/oauth.ts`'s `sha256`/`randomToken` — only the hash is ever persisted |
| `server/services.ts` | Group ownership domain logic: `resolveServiceBearerToken` (service bearer auth, mirrors `resolveAccessToken`), `getServiceOwnedGroup` (per-service group ownership check used by every group-scoped route), `createGroupForService`/`addGroupMember`/`removeGroupMember`, `createGroupOwnedDocument`/`cloneDocumentIntoGroup`, and `listServiceGroupsForUser` (workspace file browser aggregation) |
| `scripts/seed-service.mjs` | Idempotent (`npm run seed:service -- --slug <slug> --name <name>`) bootstrap of a `services` row + its principal `users` row (sentinel `.invalid` email, no `accounts` row — cannot sign in) + an initial `service_token`, printed once |
| `.github/workflows/deploy.yml` | Production deploy workflow for the self-hosted mini-PC runner |
| `app/not-found.tsx` | Global not-found page for missing/private/unpublished docs |
| `app/error.tsx` | Global recoverable error page |
| `app/manifest.ts` | Web app manifest (`/manifest.webmanifest`): standalone display, `start_url: /workspace`, dark theme/background, `any`+`maskable` PNG icons — makes Vault installable as a PWA |
| `app/icon.svg` | App/favicon icon (grayscale "vault door" mark); Next auto-links it |
| `app/apple-icon.png` | 180×180 iOS home-screen (apple-touch) icon; Next auto-links it |
| `public/icons/icon-{192,512}.png` | PWA manifest icons (used for both `any` and `maskable` purposes; mark kept inside the maskable safe zone) |
| `public/sw.js` | Update-safe service worker: network-first for navigations/HTML (new deploys show with no stale delay), cache-first only for fingerprinted immutable assets, everything else network; `skipWaiting`+`clients.claim` for instant takeover |
| `components/pwa/ServiceWorkerRegistrar.tsx` | Production-only client that registers `/sw.js` (`updateViaCache: "none"`), promotes a waiting worker via `SKIP_WAITING`, and reloads once on `controllerchange`; mounted in the root layout |
| `components/` | Shared UI components |
| `components/assets/AssetLibraryClient.tsx` | Client-side asset library masonry grid, search/filter/sort controls, owner configuration panel, tag editor/search, copy embed, and delete action |
| `components/assets/PublicAssetGallery.tsx` | Client-side public gallery asset grid and details panel with open, copy embed, and copy asset ID actions |
| `components/content-interaction-control.tsx` | Client-side like/view counter control for public documents and assets; records views when requested and only shows an active like button when signed in |
| `components/tag-autocomplete-input.tsx` | Shared cursor-aware space-separated tag input with scoped `/api/tags/completions` suggestions, keyboard navigation, and document/asset usage counts |
| `components/copy-public-link.tsx` | Client-side copy public URL button |
| `components/document-publish-control.tsx` | Client-side publish confirmation gate that warns when publishing a document with linked private asset embeds |
| `components/document-archive-form.tsx` | Client-side archive form wrapper that notifies workspace chrome to remove archived document tabs/lists before the server action redirect completes |
| `components/document-share-dialog.tsx` | Document sharing modal with direct user sharing, friend-prioritized autocomplete, thin access rows, and link-sharing controls |
| `components/settings/SettingsModal.tsx` | Large workspace settings modal shell with section navigation for account, workspace, editor, appearance, files/assets, hotkeys, core features, extension browser, installed extensions, and advanced settings |
| `components/settings/SettingsModalController.tsx` | Client controller mounted by workspace shells; listens for workspace settings-open events and opens the settings modal over the current tab |
| `components/settings/WorkspaceSettingsModalMount.tsx` | Server component that assembles account settings, preference sections, extension browser sections, and installed-extension sections for workspace shells |
| `components/settings/AccountSettingsSection.tsx` | Reusable account settings section containing the existing profile, OAuth provider, theme toggle, sign-out, and privacy model controls |
| `components/settings/PreferenceSettingsSections.tsx` | Obsidian-style modal preference sections for appearance, workspace, editor, files/assets, hotkeys, core features, commands, and advanced settings; controls autosave on change through `user_settings` server actions |
| `components/settings/ExtensionBrowserSection.tsx` | Server-rendered local extension browser/installed-extension section with permissions, contribution metadata, enable/disable, reset, and current settings display |
| `components/extensions/DocumentOverlayHost.tsx` | Pointer-safe document overlay host and overlay item primitive for trusted document-state extensions such as stickers or page annotations |
| `components/extensions/use-document-extension-state.ts` | Client hook for authenticated workspace extensions to load object-shaped document extension state and debounce writes through server actions |
| `components/markdown/MarkdownEditor.tsx` | CodeMirror Markdown editor with live-mode-first UI, autosave, Markdown toolbar, Live-mode Properties/frontmatter controls, toolbar/paste/drop asset upload insertion, an in-editor `/` slash command menu, and optional Yjs collaboration. Accepts an optional `embedSessionToken` prop (Den embed bridge): when set, `saveDocument` posts to `POST /api/embed/documents/[id]/content` with an `Authorization: Bearer` header instead of calling the session-cookie server actions, and asset upload/completions/link plus the wiki-link lookup fetch all attach the same bearer — the non-embed `/docs/[docId]` path is unchanged when the prop is absent |
| `app/api/documents/[id]/collab-token/route.ts`, `server/collab-tokens.ts`, `lib/collab-token-expiry.ts` | Fresh collaboration room tokens for an open editor (session cookie or embed bearer; edit access re-derived; 404 otherwise), and the client-side expiry read that decides when to ask |
| `components/markdown/board/board-view-prefs.ts` | Per-viewer board view preferences in localStorage (collapsed lanes per document, the key-hint strip), through `useSyncExternalStore` |
| `app/api/icons/lucide/[name]/route.ts` | One Lucide icon as SVG, for a callout whose CSS snippet sets a custom `--callout-icon` (`CalloutIcon.tsx` draws it as a mask). Replaced `lucide-react/dynamic`, whose ~2,000-icon lazy map made the first dev compile of a document route peak at ~12.5 GB (now ~3.6 GB) |
| `playwright.config.ts`, `e2e/` | The browser regression suite (§15) |
| `components/workspace/use-scroll-memory.ts` | Per-tab scroll memory for the workspace `<main>`: recorded per tab href, restored as the page grows, abandoned when the reader scrolls, skipped for `#` links and editor jumps |
| `components/workspace/NavPendingMarker.tsx` | `useLinkStatus` marker for Files-panel links: a row whose link is navigating looks selected at once (`navPendingRowClass`), before the page arrives |
| `lib/in-app-link.ts` | `inAppHrefFromClick` / `inAppHref`: whether a click on a rendered Markdown `<a>` is a plain in-app navigation the router should take (used by the editor's Read preview and `DocumentReadingFrame inAppLinks`); unit-tested |
| `components/markdown/slash-commands.ts` | The editor's two insertion menus, over one shared item list. `createSlashCommandCompletionSource`: Notion-style insert menu when `/` is typed at line start/after whitespace outside frontmatter and code; 15 core block items reuse the editor's `applyFormat`/`insertBlock`, plus extension-contributed items (`ExtensionSlashCommand`) appended after them. `createDirectiveCompletionSource`: the same items narrowed to those declaring a `directive`, reached by typing a `:::` fence — `:::cal` runs the *same* item `/calcblock` does, so the two cannot insert different markdown. Both use CodeMirror native filtering so Enter/Tab accept, and both ride the `slashMenu` setting. The `:::` source stays shut wherever a `:::` would close an open block (`isInsideCalcBlock`), or its Enter would insert a nested one |
| `extensions/calc/` | The calc extension (Phase 25 slice 6): `lib/` holds the engine (tokenizer, parser, evaluator, decimal, FX math, presentation, `document.ts` over the host's occurrences, `scan.ts` on the SDK container scanner); `analyze.ts` evaluates a document once for Read mode; `CalcInline.tsx`/`CalcBlock.tsx`/`CalcValue.tsx` render; `live.ts` draws values in Live mode; `completions.ts` offers operands (names bound *above* the statement, functions, ISO codes where one can go); `editor.tsx` has `vault.calc.insertBlock` and the toolbar button; `server.ts` has `loadRenderData` (FX table for `calc_rate_date`) and the agent actions |
| `components/markdown/completion-context.ts` | `isInsideCode` / `getFrontmatterEndLine`, shared by all three in-document completion sources so they agree on where a menu may open. They overlap in one buffer; a source with its own answer would pop a menu over text another source treats as inert |
| `components/markdown/live-blocks.ts` | Syntax-aware CodeMirror Live Preview block scanner and direct decoration field; detects `:::assets` groups, Obsidian-style callouts, standalone document embeds, GFM tables, and display math through registered core `LiveBlockSpec`s while ignoring fenced code blocks, renders inactive blocks through `StateField<DecorationSet>` widgets, and reveals literal source when the cursor enters the block |
| `components/markdown/OfficialDocEditor.tsx` | CodeMirror-based manual-save Markdown editor for official docs; no collaboration |
| `components/markdown/MarkdownToolbar.tsx` | Toolbar that inserts Markdown syntax, opens the asset upload picker, and can create/wrap `:::assets` groups |
| `components/markdown/MarkdownDocument.tsx` | Safe GFM Markdown renderer with sanitized raw HTML allowlist, frontmatter stripping, and permission-resolved asset embed rendering, including controlled image layout attributes |
| `components/theme-provider.tsx` | Root client theme provider using localStorage-backed named themes, `data-theme`, and dark-class compatibility |
| `components/theme-toggle.tsx` | Dark/light icon toggle |
| `components/profile-settings-form.tsx` | Settings form for nickname and username changes with live availability status |
| `components/user-search-field.tsx` | Reusable user search/autocomplete field with avatar/name/username/email suggestions |
| `components/document-workspace.tsx` | Client wrapper for the document editor workspace and collapsible right-side action panel |
| `components/workspace/` | Workspace shell, draggable tab bar, Ctrl/Cmd+K command palette, icon rail, file browser, docs panel, utility panels, resizable/collapsible side panels, document-state sync helpers, and new-tab components for Phase 10; settings is modal-only and no longer has a utility sidebar |
| `components/workspace/WorkspaceCommandPalette.tsx` | Workspace-wide Ctrl/Cmd+K modal with grouped results, arrow-key navigation, and quick-open search for documents, public content, assets, and official guides. Typing a leading `/` flips it into command mode: navigation/create/theme/settings/account commands plus document-scoped actions (share, publish/unpublish, copy link, save/open restore points, insert calendar, insert sticker, archive) gated on the active document's capabilities + enabled extensions via `useActiveDocumentCommand` from `WorkspaceChrome`. Actions that live in other components are reached through `lib/document-command-events.ts` (a retained command bus + `requestOpenRightPanel`): the palette opens the context panel and the share dialog / restore-points (`DocumentRestorePoints`) / editor claim the pending command on mount or via live subscription. An empty search field shows recently opened pages (last-opened order, tracked in `WorkspaceChrome` and read via `useRecentWorkspacePages`); command rows render the canonical `/slug` token alongside the descriptive label. Command mode ranks via `command-ranking.ts` — a flat relevance-ranked list while querying, grouped browse only when the term is empty |
| `components/workspace/command-ranking.ts` | Pure relevance ranker (`rankCommands`) for the command palette's `/` command mode: tiered scoring (exact slug > slug prefix > label prefix > word-boundary > substring > group/keyword) with a whole-query prefix bonus; unit-tested, no React imports |
| `components/embed/EmbedThemeSync.tsx` | Client component mounted on `/embed/editor/[docId]`; applies a validated `?theme=` query param through the existing `useVaultTheme().setTheme` so the embed matches Den's chrome |
| `components/ui/` | shadcn/ui components |
| `db/` | Database client/schema/migrations |
| `db/index.ts` | Drizzle/Postgres client |
| `db/schema.ts` | Auth, document, permission, collaboration, friend, official docs, uploaded asset, document extension state, user settings, metadata/tag, and public interaction schema |
| `lib/` | Shared helpers |
| `lib/extensions/types.ts` | Shared extension types the SDK re-exports: permissions, state values and visibility, agent action shape and context, slash/command/overlay contribution metadata, settings fields, and the core Live-block spec types |
| `extensions/<name>/` | One folder per extension (Phase 25, `docs/23_EXTENSION_SDK_PLAN.md`): `manifest.ts` (identity, permissions, settings schema, syntax claims, slash/command metadata), optional `render.tsx`/`editor.tsx`/`server.ts`, shared state and tests. `extensions/tasks/` declares the `:::tasks` leaf block, its lazy query renderer, and four agent actions; the Tasks workspace views remain core until the SDK has a panel contribution. Imports only `@/lib/extension-api` (ESLint-enforced) |
| `extensions/manifests.ts`, `registry.client.ts`, `registry.server.ts` | **Generated** by `scripts/generate-extension-registry.mjs` (`npm run ext:registry`, also `predev`/`prebuild`); the only `extensions/` files core may import. `extensions/contract.test.ts` fails when they are stale and checks every extension's manifest/server invariants |
| `lib/extension-api/` | The extension SDK: `defineManifest` (isomorphic) and `defineServer` (typed so action ids and permissions are checked against the manifest at compile time; `define.typetest.ts` guards that) |
| `lib/extension-host/` | Core-owned host. `manifests.ts` is the client-safe view of installed manifests (`installedManifests`, `getExtensionManifest`, `getInstalledExtensionIds`, `getSlashCommandContributions`); `server.ts` (`"server-only"`) adds server modules and agent actions (`serverExtensionEntries`, `listAgentActions`, `findAgentAction`) and asserts the action invariants at load; `syntax.ts` finds which extensions a document's Markdown uses; `loading.ts` picks client modules to load; `blocks.ts` maps claimed directive names to extensions from manifests (parser-free: client hosts import it) and scans installed containers; `plan.ts` splits a Markdown run into parts and keyed occurrences for `MarkdownDocument`; `editor-handle.ts` is the `EditorHandle` and owns `insertBlock`/`insertInline` |
| `app/dev/extensions/`, `components/extensions/playground/` | Development-only extension playground (404 in production): fixtures rendered Live/Read/Public/disabled from in-memory state. Fixtures are read by `lib/extension-host/fixtures.server.ts` |
| `extensions/README.md` | Author guide for extensions: the model, the enforced rules, a walkthrough, testing, and what the SDK does not support yet |
| `components/extensions/ExtensionOverlays.tsx` | Extension overlays: `ExtensionOverlayLayer` (per-extension lazy, isolated layers; editor-module overlay substituted where editable) and `ExtensionOverlaySurface` (wraps a read view's document; no-op without overlays) |
| `components/extensions/ExtensionBlockHost.tsx` | The one component every extension block renders through, in Read mode, on public pages and inside Live widgets: lazy component, Suspense, per-extension error boundary with a source fallback |
| `server/extension-runtime.ts` | `resolveViewerExtensions(userId)` (enabled ids + settings, one query, request-cached) and `resolveDocumentExtensions({ surface, document, canEdit, userId })` → `DocumentExtensions`, the single extension prop every document page passes down. Public/share/guide pages call it with `userId: null` |
| `server/extension-actions.ts` | `runExtensionActionAction`: an extension UI's only server entry point; runs the MCP action dispatcher with `caller: "extension"` |
| `components/extensions/ExtensionLinkHost.tsx`, `lib/extension-host/links.ts` | Wiki-link previews: `resolveLinkPreview` asks render modules' `links.preview` (first non-null wins); the link host renders a read surface's link as a `LinkPreviewCard` or as the plain fallback. Loads the preview's `MarkdownDocument` with `next/dynamic` |
| `lib/markdown/directive-blocks.ts`, `lib/markdown/directives.ts`, `lib/markdown/directive-occurrences.ts` | Core directive grammar for extensions: the one line scanner for leaf and container blocks (fenced-code aware), the shared remark plugins with the inline collector and render plugin (one traversal, so keys always match; unclaimed directives restored as text), and the planner that numbers pieces and keys occurrences |
| `components/extensions/ExtensionDocumentHost.tsx`, `extension-analysis.tsx`, `use-live-contributions.ts` | `ExtensionDocumentProvider` (a document's occurrences, handed to the client once) and `ExtensionInlineHost`; `loadAnalyzed`/`analyzeOnce` (component and `analyze` loaded together, analysis once per document); the editor's lazy loader for `live` contributions |
| `lib/fx/currencies.ts`, `lib/fx/table.ts` | Core FX reference data: ISO 4217 codes/minor units/names, the `FxRateTable` shape and day keys; extensions reach them through `@/lib/extension-api/fx` |
| `lib/mcp/workspace-context.ts`, `lib/mcp/workspace-index.ts` | MCP read-tool backing: one per-call snapshot of every readable document with `folderPath`/`path` and the visible folders; pure search ranking (multi-term AND over title/folder path/body, 1-based hit lines), outlines with line numbers As of 2026-12-06 the search is ranked, not a strict AND: `rankDocuments` matches whole words and word starts (case- and accent-insensitive), weights title > aliases/summary > tags > folder > headings > body, and lists partial matches below full ones with matched and missed terms |
| `lib/mcp/knowledge-base.ts`, `lib/mcp/document-links.ts` | Knowledge-base tools (docs/30), both pure. `buildKnowledgeBaseContext` backs `get_context`: finds the caller's own root `.kb` folder, returns its README and Index and ranks its other notes against a task, packing whole bodies into a character budget. `buildDocumentLinks` gives `read_document`/`get_outline` their `links` (outbound, backlinks, unresolved), resolving `doc:<id>`, titles and aliases only within the caller's readable snapshot; an ambiguous or unreadable target is unresolved |
| `lib/mcp/tool-result.ts`, `lib/mcp/instructions.ts` | Shared MCP result helpers (`json`/`failure`/`runTool`) and the server `instructions` string sent on connect (workflow for finding, editing and extensions, plus a pointer to a `.kb` knowledge-base folder when the user has one, docs/30) |
| `lib/mcp/rate-limits.ts` | MCP per-grant rate limits (docs/15 Phase 4): budgets keyed by `clientId + userId` (120 tool calls/min, of which 30 writes/min), `classifyMcpToolCall` (built-in write tools, `run_extension_action` by the action's `mutates`), and `refuseOverBudgetToolCalls`, which the MCP route runs after `withMcpAuth` to answer an over-budget `tools/call` with a JSON-RPC error (`-32029`, HTTP 200, retry seconds in `data`) |
| `lib/mcp/observability.ts`, `lib/mcp/log.ts`, `lib/mcp/usage.ts` | `instrumentMcpTools` wraps every registered tool: one JSON log line per call (`{"scope":"mcp","event":"tool_call",tool,action,kind,outcome,userId,clientId,durationMs}`; never arguments, results, error text or tokens) and an entry in the bounded in-process usage store (per grant: counters and the last 20 calls, at most 500 grants, on `globalThis`, reset on restart) |
| `lib/mcp/oauth-clients.ts`, `lib/mcp/authorize-request.ts`, `lib/mcp/oauth-rate-limits.ts` | OAuth AS hardening: redirect URI policy (`https`, loopback-only `http`, private-use app schemes; no fragment, credentials or script/file schemes), safe display of self-reported client names, authorization request parsing shared by the consent page and its action, and per-address/per-client/per-user limits for `/oauth/register`, `/oauth/token` and the consent form |
| `server/mcp-oauth.ts`, `app/oauth/error/page.tsx`, `app/oauth/oauth-error-view.tsx` | `resolveAuthorizingClient` (client exists, redirect URI registered and still passes the policy) for `/oauth/authorize`; the error screen shown instead of any redirect when it fails |
| `server/mcp-connections.ts`, `server/mcp-connections-actions.ts`, `components/settings/ConnectedAppsSettingsSection.tsx` | Settings → Connected apps: live grants per user (client name marked unverified, redirect host, first connected, last used or last token refresh, call counts, recent calls) and Revoke (revokes every token of that user's grant and its pending codes) |
| `server/extension-documents.ts` | `"server-only"` backing for the extension `documents` service: read-scoped `listDocumentsByTagForUser`, owner-scoped `findOwnedDocumentByTitleForUser`, and `createDocumentForUser` (first writable folder, else root) |
| `components/extensions/ExtensionHostProvider.tsx` | Workspace-layout provider holding the viewer's enabled extensions and loading their client modules once per session (`useExtensionHost()`) |
| `lib/auth.ts` | Re-export of auth helpers for app imports |
| `lib/collab-token.ts` | Signed room token creation/verification for collaboration |
| `lib/embed-boot-token.ts` | Sibling module to `lib/collab-token.ts` for the Den embed bridge: same `v1.<payload>.<sig>` HMAC-off-`AUTH_SECRET` shape, but signs/verifies a short-lived (≤60s) `{ jti, documentId, vaultUserId, expiresAt }` boot token. Signature/expiry verification only — single-use enforcement lives in `server/embed.ts` (needs DB access) |
| `lib/embed-session-token.ts` | Den embed bridge cookie-fix follow-up: another `lib/collab-token.ts` sibling, same `v1.<payload>.<sig>` HMAC-off-`AUTH_SECRET` shape, signing/verifying a **multi-use**, 4-hour-default `{ documentId, vaultUserId, expiresAt }` token (no `jti`/replay table — unlike the boot token it authenticates many requests over a live embed editing session, not one page render). Minted once by `/embed/editor/[docId]` after the boot token redeems; identity assertion only — every accepting route must still re-run its own DB permission check against `vaultUserId`. Covered by `lib/embed-session-token.test.ts` (sign/verify, expiry, tampered signature/payload, malformed input) |
| `lib/embed-auth.ts` | Shared `Authorization: Bearer …` header parsing + `resolveAccessToken` lookup for the Den embed bridge routes (`/api/me`, `/api/embed/**`), mirroring the `verifyToken` pattern in `app/api/mcp/[transport]/route.ts` |
| `lib/content-metadata.ts` | Frontmatter and space-separated tag parsing helpers for document/asset metadata indexing |
| `lib/content-search-query.ts` | Shared content search parser/matcher for bare mixed search plus `tags:`, `kind:`, `owner:`, `visibility:`, and `sort:` tokens |
| `lib/markdown.ts` | Shared Markdown limits |
| `lib/site-url.ts` | Shared canonical site-origin helper used by metadata, robots, and sitemap generation; prefers `NEXTAUTH_URL`, then `NEXT_PUBLIC_APP_URL`, then production `https://vault.ems-place.com` |
| `lib/repo-docs.ts` | Filesystem loader for repo-backed docs and legal Markdown content |
| `lib/permissions.ts` | Server-side document access helpers |
| `lib/slug.ts` | Public slug generation helper |
| `lib/asset-embeds.ts` | Markdown asset embed parser/renderer for `![[asset:id|label]]` references, controlled `{layout align width caption alt}` image attributes, PDF/file cards, and first-pass `:::assets` grid groups |
| `lib/storage/r2.ts` | Server-only private R2/S3-compatible object helper for uploaded asset storage; exposes put/get/head/delete helpers and validates env lazily |
| `lib/utils.ts` | shadcn utility for class merging |
| `server/documents.ts` | Document server actions and queries. `saveMarkdownDocumentAction`/`saveDocumentTitleAction` are now thin session-cookie wrappers over exported, permission-check-free cores `saveMarkdownDocumentCore`/`saveDocumentTitleCore` (explicit `actorId` param) — shared with `POST /api/embed/documents/[id]/content` so the embed session token path and the normal editor save the exact same way |
| `server/assets.ts` | Uploaded asset domain helpers for auth, file validation, quota accounting, R2 upload, metadata queries, editor autocomplete, explicit document linking, publish-warning analysis, stale document-link cleanup, public asset listing, owner metadata updates, document links, and read authorization. `buildAssetContentUrl` takes an optional `embedSessionToken` third arg (appends `?embed=`), threaded through `listAssetResolutionsForDocument`'s optional 4th param; `getOptionalAssetUserForContentRequest`/`getOptionalAssetUserFromRequest`/`requireAssetUserFromRequest` resolve identity from the Vault session cookie first, falling back to an embed session bearer token (query param for the `<img>`-driven content route, `Authorization` header elsewhere) — identity assertion only, every existing permission check downstream is unchanged |
| `server/content-metadata.ts` | Metadata sync helpers that mirror document frontmatter into `document_metadata`/`document_tags`, asset tags into `asset_tags`, and scoped tag suggestions for autocomplete |
| `server/tags-admin.ts` | Admin-only canonical tag and alias actions plus tag usage listing and safe orphan deletion helpers |
| `server/content-interactions.ts` | Public document/asset likes, daily unique-ish views, count aggregation, viewer-like state, and simple score calculation |
| `server/content-viewer.ts` | Server-side viewer identity helper for signed-in user ids or hashed anonymous view identifiers |
| `server/document-extensions.ts` | Permission-checked CRUD helpers for `document_extension_states`; editors can write, readers can read public extension state, explicit collaborators can read private state, and editor-only state requires edit access |
| `server/document-extension-actions.ts` | Server actions that expose sanitized extension-state records to authenticated workspace clients without leaking raw database rows |
| `server/user-settings.ts` | Validated server helpers for `user_settings` and `user_extension_settings`, including per-user extension enablement/reset helpers |
| `server/user-settings-actions.ts` | Server actions for modal preferences, extension enablement, reset, and schema-validated extension settings writes |
| `server/admin.ts` | Admin user listing/search, role changes, bans, and unbans |
| `server/authz.ts` | DB-backed active-user and admin guards; active bans redirect to `/banned` |
| `server/dev-auth.ts` | Dev-only local sign-in action that creates Auth.js database sessions |
| `server/official-docs.ts` | Official documentation queries and admin save/create actions |
| `server/embed.ts` | Den embed bridge boot-token DB layer: `mintEmbedBootToken` (thin wrapper over `lib/embed-boot-token.ts`) and `consumeEmbedBootToken`, which verifies signature/expiry then atomically inserts the token's `jti` into `embed_boot_token_uses` (`onConflictDoNothing`) to enforce single-use — a replay or a page refresh both return null |
| `content/docs/` | Repo-backed canonical user documentation rendered with the same docs UI as DB docs; includes getting started, collaboration, customization, security, and asset guides |
| `content/legal/terms.md` | Repo-backed Terms and Conditions copy shown on `/terms` |
| `content/legal/privacy.md` | Repo-backed Privacy Policy copy shown on `/privacy` |
| `server/friends.ts` | Friend request and friendship server actions/queries |
| `server/profile.ts` | Profile completion, profile gate, and user search helpers |
| `server/workspace.ts` | Authenticated workspace data loader for the shell and sidebar document lists |
| `server/live-events.ts`, `server/live-audience.ts`, `lib/live/wire.ts` | Live-update bus (docs/29): `publishLiveEvent`, one `LISTEN` on `vault_events` per process, per-topic audience resolvers (superset, limited to connected users), wire format and payload splitting |
| `app/api/events/route.ts` | The one SSE stream per tab: `event: live` `{t, i?}` frames for notices meant for the signed-in user; heartbeat 25 s, active-user re-check every 5 min |
| `lib/live/bus.ts`, `lib/live/bindings.ts`, `lib/live/bindings/*.ts`, `lib/live/query-keys.ts`, `components/live/LiveProvider.tsx` | Client bus (local + remote notices, burst coalescing, hidden-tab hold, resync after reconnect), per-area topic bindings, TanStack Query keys and provider (mounted in the workspace layout) |
| `server/workspace-tree.ts`, `server/workspace-tree-live.ts`, `app/api/workspace/tree/route.ts`, `app/api/workspace/items/route.ts`, `lib/live/workspace-tree.ts`, `lib/live/workspace-tree-sync.ts` | Live file tree: shared item mapping and id-filterable listings, publish helpers (pre-write audience capture, throttled body-save notice), whole-tree and by-id endpoints, normalized client tree with version guard and serial fetch queue |
| `server/asset-live.ts`, `lib/live/assets-queries.ts`, `components/assets/asset-queries.ts` | Live assets: `publishAssetsChanged`, asset query keys/fetchers and hooks for the panel summary, library and Bin |
| `server/public-documents-feed.ts`, `app/api/workspace/public-documents/route.ts`, `lib/live/public-documents.ts` | Live public-document list (gallery and search panels) |
| `app/api/workspace/friends/route.ts`, `lib/live/friends.ts` | Live friends for the share pickers (document sharing, folder settings): `useLiveFriends`, refetched on `friends` only |
| `components/live/LiveSettingsSync.tsx`, `components/live/LiveRouteRefresh.tsx`, `components/live/use-live-router-refresh.ts`, `components/settings/use-server-synced-state.ts` | Settings and friends across tabs: debounced `router.refresh()` on a topic (optionally only for notices naming given ids: the document page on `styles`), theme/confirm-before-Bin apply, settings forms and the asset library's view prefs adopting new stored values only while untouched |
| `auth.ts` | Auth.js configuration, Drizzle adapter, GitHub provider, session callback |
| `scripts/collab-server.mjs` | Hocuspocus/Yjs collaboration websocket service |
| `scripts/reconcile-assets.mjs` | Asset maintenance script for quota drift, unused private assets, missing objects, orphaned R2 objects, quota repair, and orphan deletion |
| `scripts/export-assets.mjs` | Exports asset metadata plus active R2 object bytes to a local backup directory |
| `docs/` | Planning and project knowledge |
| `docs/09_MARKDOWN_PIVOT_PLAN.md` | Structured plan and status notes for the Markdown backbone pivot |
| `docs/10_WORKSPACE_UI_REVAMP_PLAN.md` | Structured plan for replacing the dashboard-centric UI with an Obsidian-like workspace shell |
| `docs/11_ASSET_STORAGE_AND_LIBRARY_PLAN.md` | Private-by-default uploaded asset storage, asset library, explicit asset publishing, and gallery integration plan |
| `docs/12_EXTENSION_REGISTRY_PLAN.md` | Trusted built-in extension registry, document extension state, overlay, and future verified plugin plan |
| `docs/13_SETTINGS_AND_EXTENSION_BROWSER_PLAN.md` | Settings modal, user settings storage, extension settings, local extension browser, runtime enablement, and stickers-ready checkpoint plan |
| `docs/14_METADATA_TAGS_SEARCH_PLAN.md` | Shared document/asset metadata, tags, gallery search, Ctrl+K search, likes, views, and trending implementation plan |
| `docker-compose.yml` | Local Postgres service |
| `docker-compose.production.yml` | Production web/postgres/migration compose file with `/healthz` container liveness healthcheck |
| `Dockerfile` | Production standalone Next.js image (runner includes `ffmpeg` for server-made video posters; `FFMPEG_PATH`/`FFPROBE_PATH` override the binaries) |
| `Dockerfile.collab` | Production collaboration service image |
| `scripts/backup-db.sh` | Bash Postgres backup script |
| `scripts/backup-db.ps1` | PowerShell Postgres backup script |
| `desktop/` | The Windows desktop shell (Tauri v2, plan 27): `splash/` (the only local page: instant paint, health check, offline screen), `src-tauri/src/` (`main.rs`, `config.rs` target URL, `navigation.rs` guard, `user_agent.rs`, `commands.rs`, `desktop_marker.js`), `capabilities/main.json`. Own `package.json`; excluded from the web lint, tsc, vitest, Docker context and deploy paths. Builds to `c:\Things\vault-desktop-target`, outside the repo |
| `lib/desktop/login-code.ts`, `server/desktop-auth.ts`, `app/desktop/connect/`, `app/api/desktop/session/route.ts` | Desktop app sign-in (docs/04 §14.6): the HMAC sign-in code, PKCE and the `Sec-Fetch` rule (pure); minting, single-use exchange and session creation; the browser consent page; the exchange route |
| `lib/desktop/settings.ts`, `capture.ts`, `downloads.ts`, `updates.ts` | Typed wrappers and stores for the shell's settings, quick-capture, download and update commands and events |
| `components/settings/DesktopSettingsSection.tsx` | Settings → Desktop app (desktop only): close behaviour, open at login, capture shortcut, snap layouts on hover, version and update check |
| `app/desktop/capture/` | The quick-capture popup page (signed out / Tasks off / capture UI; never redirects) |
| `.github/workflows/desktop-release.yml` | Builds the Windows installer on a hosted runner: a `desktop-v*` tag makes a draft release (installer, `.sig`, `latest.json`); a manual run is a dry run. Needs the `TAURI_SIGNING_PRIVATE_KEY` secret. Never triggers the site deploy |
| `lib/desktop/window.ts`, `components/desktop/` | Window commands and a window-state store; `WindowControls` (caption buttons), `FallbackTitleBar`, `DesktopManners` (context menu), `useIsDesktop`. Styles in `app/styles/desktop.css` |
| `components/workspace/closed-tabs.ts` | Per-session stack of closed tabs for Reopen closed tab |
| `lib/desktop/detect.ts`, `lib/desktop/bridge.ts` | Web side of the desktop shell: UA and `data-desktop` detection (UI only), and the single module that touches `window.__TAURI__` (no-ops in a browser) |
| `scripts/generate-icons.mjs` | Draws the Vault mark from geometry and writes every web icon; `--desktop` also writes the shell's icon source, tray icon and splash icon |
| `lib/asset-restore.ts`, `lib/asset-restore-client.ts`, `server/asset-restore.ts`, `server/asset-restore-storage.ts`, `app/api/assets/missing/**`, `components/assets/MissingFilesBanner.tsx`, `RestoreMissingDialog.tsx`, `RestoreFromFileDialog.tsx`, `useMissingAssets.ts` | Restore missing files (after the 2026-12-02 incident): lists the owner's `ready`/`trashed` assets whose object is gone (one bucket listing), matches dropped files by exact size plus name (size-only matches only when ticked), and puts the bytes back under the existing record with a presigned multipart upload to the record's own empty key, verified by size, type and (when stored) SHA-256; renditions reset so they regenerate. Banner and "File missing" tiles in `/assets`. **Restore from a file** (Details panel of one missing file, `replace: true`): any file of the same kind (an image for an image), named anything; a different size or format asks "are you sure" (`checkReplacementFile`), then the row takes the new size, format and checksum, its dimensions/date taken/duration are cleared for renditions to refill, and storage use changes by the difference under the quota. The replacement size travels in the signed token (`<upload>.<size>.<mac>`) |
| `server/bucket-identity.ts` | Ties the asset bucket to this database: `getDeploymentId`, `readBucketDeploymentId`, `verifyBucketIdentity` (the production server claims an unmarked bucket on its first cleanup run). Everything that deletes stored files checks it |
| `scripts/dev-storage.mjs` | Creates the local dev bucket in the `storage` service and allows browser uploads; refuses any non-localhost endpoint |
| `scripts/watch-deploy.sh` | Waits for the GitHub Actions deploy of a pushed commit (default `HEAD`) and reports it: exit 0 deployed (health and runner lines), 1 failed (failed step's log tail), 2 no run (docs-only push). Run in the background after every push (`AGENTS.md` §4) |
| `scripts/dev-watchdog.ps1`, `scripts/dev-stop.ps1`, `scripts/dev-processes.ps1` | Local dev safety on Windows: the watchdog kills this repo's dev node processes above 40 processes or 20 GB; dev-stop ends next dev, collab, Playwright and the watchdog; both match only processes whose command line has the repo path or `collab-server.mjs` (`AGENTS.md` §5) |
| `scripts/restore-db.sh` | Bash Postgres restore script |
| `scripts/restore-db.ps1` | PowerShell Postgres restore script |
| `.env.example` | Committed placeholder environment values |

---

## 4. Environment Variables

### Local

```env
DATABASE_URL=postgres://vault:vault@localhost:5432/vault
AUTH_SECRET=replace-with-a-generated-secret
NEXTAUTH_URL=http://localhost:3000
GITHUB_CLIENT_ID=replace-with-github-oauth-client-id
GITHUB_CLIENT_SECRET=replace-with-github-oauth-client-secret
GOOGLE_CLIENT_ID=replace-with-google-oauth-client-id
GOOGLE_CLIENT_SECRET=replace-with-google-oauth-client-secret
NEXT_PUBLIC_COLLAB_URL=ws://localhost:1234
COLLAB_PORT=1234
ENABLE_DEV_LOGIN=true
ASSET_STORAGE_DRIVER=r2
R2_BUCKET=vault-assets
R2_ENDPOINT=https://<cloudflare-account-id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=replace-with-r2-access-key-id
R2_SECRET_ACCESS_KEY=replace-with-r2-secret-access-key
ASSET_ROUTE_BASE_PATH=/api/assets
# Per-upload size caps: Admin -> Assets -> Upload limits (not env vars)
ASSET_PRIVATE_CACHE_SECONDS=0
ASSET_PUBLIC_CACHE_SECONDS=3600
EMBED_FRAME_ANCESTORS=https://den.ems-place.com
```

### Production

```env
# Add production env vars here, but never commit real secret values
```

Rules:

- Do not store real secrets in this file.
- Use placeholder values only.
- Record what each variable is for.

| Variable | Required? | Used by | Purpose |
|---|---:|---|---|
| `DATABASE_URL` | Yes | App/Drizzle | PostgreSQL connection |
| `DATABASE_POOL_MAX` | Optional | `db/index.ts` | Connections the app's main Postgres pool may open; default `4`, capped at `20` (it was hard-coded to `1` until 2026-12-02, which serialized every query of a request). Budget with the collab server (5) and the document write-lock pool (4) against `max_connections`; `1` restores the old behavior |
| `AUTH_SECRET` | Yes | Auth.js | Session/auth secret |
| `NEXTAUTH_URL` | Yes | Auth.js | Public app URL |
| `GITHUB_CLIENT_ID` | Yes | Auth.js | GitHub OAuth |
| `GITHUB_CLIENT_SECRET` | Yes | Auth.js | GitHub OAuth secret |
| `GOOGLE_CLIENT_ID` | Yes | Auth.js | Google OAuth |
| `GOOGLE_CLIENT_SECRET` | Yes | Auth.js | Google OAuth secret |
| `NEXT_PUBLIC_COLLAB_URL` | Optional | Editor | WebSocket URL for live collaboration; when absent, editor falls back to normal autosave |
| `COLLAB_PORT` | Optional | Collab service | Internal Hocuspocus listen port, default `1234` |
| `ENABLE_DEV_LOGIN` | Optional | Login page | Enables dev-only local Auth.js database-session login when not production; defaults enabled outside production unless set to `false` |
| `ASSET_STORAGE_DRIVER` | Optional | Asset planning | Storage backend selector; current implementation is R2 only |
| `R2_BUCKET` | Required for uploads | Asset storage helper | Private R2 bucket name for uploaded asset bytes |
| `R2_ENDPOINT` | Required for uploads | Asset storage helper | Account-level R2 S3 API endpoint, `https://<cloudflare-account-id>.r2.cloudflarestorage.com`, without bucket suffix |
| `R2_ACCESS_KEY_ID` | Required for uploads | Asset storage helper | Server-only R2 S3-compatible access key |
| `R2_SECRET_ACCESS_KEY` | Required for uploads | Asset storage helper | Server-only R2 S3-compatible secret key |
| `ASSET_ROUTE_BASE_PATH` | Optional | Asset renderer/API | Vault route prefix for permission-checked asset reads, default `/api/assets` |
| `ASSET_PRIVATE_CACHE_SECONDS` | Optional | Asset content route | Cache seconds for private asset responses; current default is `0` |
| `ASSET_PUBLIC_CACHE_SECONDS` | Optional | Asset content route | Cache seconds for explicitly public asset responses; current default is `3600` |
| `ASSET_MAINTENANCE` | Optional | `server/asset-maintenance-scheduler.ts` | **Opt-in since 2026-12-02**: the daily asset cleanup runs only where this is `on`, which `docker-compose.production.yml` sets for the production web service; unset or anything else means off. The cleanup also refuses to touch storage unless the bucket's deployment marker matches this database (`server/bucket-identity.ts`). History: it used to be on by default for every production build; `off` stopped it. It only runs automatically in production with R2 configured; the admin "Run now" button works regardless |
| `EMBED_FRAME_ANCESTORS` | Optional | `lib/security/csp.ts`, `proxy.ts` | Comma-separated origin allow-list for `frame-ancestors` on `/embed/...` routes only (Den embed bridge); defaults to `https://den.ems-place.com` when unset/empty; a literal `*` in the value is filtered out rather than passed through |
| `CODE_EXECUTION_ENABLED` | Optional | `server/code-runtime.ts`, `scripts/deploy.sh` | `true` lets Vault accept code-execution jobs, and makes each deploy build the sandbox images and (re)start the `vault-runner` service. Off by default; when off, submission 404s, capabilities report nothing runnable, and the deploy removes any runner. **Who** may run code is a per-user admin grant (`users.code_execution_allowed`), not an env var — `CODE_EXECUTION_USER_IDS` was retired 2026-09-25 and is ignored |
| `CODE_RUNNER_TOKEN` | Required with execution | `server/code-api.ts`, `runner/worker.mjs` | Shared runner secret, compared in constant time; under 32 chars is refused outright. Never passed into a sandbox |
| `CODE_RUNNER_IMAGE_PREFIX` | Optional | `server/code-runtime.ts` | Prefix for runner image names; defaults to `vault-runner-proof-` (the slice 3 images) |
| `CODE_RUNNER_URL`, `CODE_RUNNER_ID`, `CODE_RUNNER_PROFILES`, `CODE_RUNNER_RUNTIME`, `CODE_RUNNER_ALLOW_UNSANDBOXED`, `CODE_RUNNER_IDLE_MAX_MS` | Runner only | `runner/worker.mjs` | Read by the host-side runner process, not by Vault. `ALLOW_UNSANDBOXED=1` permits plain `runc` for local development and must never be set on a real host. `IDLE_MAX_MS` (default 3000) caps the idle claim backoff (1s, 2s, then the cap, ±10% jitter; reset after a job) |

---

## 5. Database State

Current database engine:

```txt
PostgreSQL 16 via `docker compose up -d postgres`
```

Current ORM:

```txt
Drizzle ORM configured
```

Current tables:

| Table | Exists? | Purpose |
|---|---:|---|
| `users` | Yes | Auth users |
| `accounts` | Yes | OAuth accounts |
| `sessions` | Yes | Auth sessions |
| `verification_tokens` | Yes | Email login tokens |
| `documents` | Yes | Documents/notes |
| `document_permissions` | Yes | Per-document access |
| `document_share_links` | Yes | Revocable copyable document share links |
| `document_collab_states` | Yes | Durable Yjs CRDT snapshots for collaboration room reload/reconnect safety |
| `document_extension_states` | Yes | Permission-scoped JSON state for trusted built-in document extensions |
| `user_settings` | Yes | Per-user workspace, editor, appearance, files/assets, hotkey, and advanced settings JSON |
| `user_extension_settings` | Yes | Per-user trusted built-in extension enablement and settings JSON |
| `document_versions` | Yes | Batched Markdown restore checkpoints |
| `document_tasks` | Yes | Disposable Markdown task projection; nullable `priority` and `repeat` rule fields added by migrations 0026/0027, applied locally |
| `document_task_index` | Yes | Source/index timestamps for lazy task refresh; migration 0026 invalidates stamps for reparsing unchanged documents |
| `friend_requests` | Yes | Friend request workflow |
| `friendships` | Yes | Accepted friendships |
| `official_docs` | Yes | Admin-authored public user documentation |
| `assets` | Yes | Uploaded asset metadata for private R2-backed images and PDFs |
| `document_assets` | Yes | Links between documents and embedded uploaded assets |
| `tags` | Yes | Global canonical tag vocabulary for documents and assets |
| `tag_aliases` | Yes | Admin-managed aliases that point alternate slugs at canonical tags |
| `document_metadata` | Yes | Frontmatter-derived indexed metadata for documents |
| `document_tags` | Yes | Many-to-many document/tag links |
| `asset_tags` | Yes | Many-to-many asset/tag links |
| `content_likes` | Yes | Signed-in likes for public documents/assets |
| `content_views` | Yes | Daily unique-ish view events for public documents/assets |
| `folders` | Yes | User-owned document folder tree (`parent_id` self-reference, soft-deleted); `default_tags` holds tag slugs every document inside inherits |
| `folder_permissions` | Yes | Per-folder viewer/editor grants that cascade to every document in the folder and its subfolders |
| `fx_rates` | Yes | Daily currency-conversion rates backing the `:calc` extension, unique per `(base, quote, rate_date)` |
| `code_jobs` | Yes | Durable code-execution queue: private source/stdin/output, lease + attempt token per claim, 24h retention; unique per `(user_id, request_id)` |
| `snippets` | Yes | User-authored CSS snippets (source + sanitized compiled output) |
| `document_snippets` | Yes | Ordered per-document snippet attachments |
| `mcp_clients` | Yes | Registered OAuth clients (dynamic registration or pre-seeded) for `/api/mcp` and the Den embed bridge |
| `mcp_auth_codes` | Yes | Short-lived, single-use PKCE authorization codes (hashed) |
| `mcp_tokens` | Yes | Issued OAuth access/refresh token pairs (hashed), the bearer store `resolveAccessToken` reads for both `/api/mcp` and the Den embed bridge routes |
| `embed_boot_token_uses` | Yes | Den embed bridge: records each embed boot token's `jti` as it is redeemed by `/embed/editor/[docId]`, enforcing single-use via the primary key; rows past `expiresAt` are opportunistically pruned by `consumeEmbedBootToken` |
| `services` | Yes | Den embed bridge group ownership: ties an integrating service's OAuth identity (`mcp_clients`, nullable) and display metadata to a `principal_user_id` that structurally owns everything the service creates |
| `groups` | Yes | Den embed bridge: a group of Vault users that can own documents; `service_id` is nullable (a plain group with no service is a reserved future direction, not created by anything today) |
| `group_members` | Yes | Den embed bridge: grants `editor` (at most) on the owning group's documents via `getDocumentAccess`; the sole revocation surface is `scripts/collab-server.mjs`'s SQL twin re-checking this table on every collab connect |
| `service_tokens` | Yes | Den embed bridge: hashed bearer credentials that authenticate a service itself (not a Vault user) for the owner-op APIs (`/api/embed/groups`, `/api/embed/documents`) |

Current migrations:

| Migration | Purpose | Applied locally? | Applied production? |
|---|---|---:|---:|
| `0000_closed_jackal.sql` | Auth.js users/accounts/sessions/verification_tokens | Yes | No |
| `0001_black_barracuda.sql` | Documents and document_permissions | Yes | No |
| `0002_sturdy_archangel.sql` | Friend requests and friendships | Yes | No |
| `0003_slimy_puppet_master.sql` | Adds transitional `documents.markdown` column | Yes | No |
| `0004_goofy_kylun.sql` | Adds `users.profile_completed_at` and `users_name_idx` | Yes | No |
| `0005_high_captain_midlands.sql` | Drops legacy `documents.content` JSONB column | Yes | No |
| `0006_chilly_quasimodo.sql` | Adds `document_versions` restore checkpoint table | Yes | No |
| `0007_special_morbius.sql` | Adds user role/ban fields and `official_docs` | Generated | No |
| `0008_overrated_radioactive_man.sql` | Adds `official_docs.category`, `official_docs.sort_order`, and category/order index | Generated | No |
| `0009_simple_korvac.sql` | Adds `document_share_links` for copyable document access links | Generated | No |
| `0010_fast_phantom_reporter.sql` | Adds `document_collab_states` for durable Yjs room state | Generated | No |
| `0011_tiresome_ultimates.sql` | Adds user storage quota fields, `assets`, and `document_assets` for private uploaded asset metadata | Generated | No |
| `0012_tiny_tana_nile.sql` | Adds `document_extension_states` for trusted extension state keyed by document, extension, and state key | Generated | No |
| `0013_majestic_fabian_cortez.sql` | Adds `user_settings` and `user_extension_settings` for modal preferences and per-user extension enablement/configuration | Generated | No |
| `0014_real_lizard.sql` | Adds shared metadata/tag/search foundation tables plus public content likes/views | Generated | No |
| `0015_common_spiral.sql` | Adds `folders`/`folder_permissions` and `documents.folder_id` | Generated | No |
| `0016_flawless_betty_ross.sql` | Raises the default `users.storage_quota_bytes` to 50 MiB | Generated | No |
| `0017_optimal_silver_fox.sql` | Adds `mcp_clients`, `mcp_auth_codes`, `mcp_tokens` for the self-hosted MCP OAuth authorization server | Generated | No |
| `0018_rainy_serpent_society.sql` | Adds `snippets` and `document_snippets` for user-authored CSS snippets | Yes | No |
| `0019_lazy_slyde.sql` | Adds `embed_boot_token_uses` for the Den embed bridge's single-use boot token | Yes | No |
| `0020_military_wilson_fisk.sql` | Adds `services`, `groups`, `group_members`, `service_tokens`, and `documents.owning_group_id` for the Den embed bridge's group ownership | Generated | No |
| `0021_hot_triathlon.sql` | Adds `fx_rates` for the `:calc` extension's daily currency-conversion rates | Yes | No |
| `0022_hesitant_union_jack.sql` | Adds `folders.default_tags` (jsonb `string[]`, default `'[]'`) for folder-inherited document tags | Yes | No |
| `0023_lively_cable.sql` | Adds `code_jobs`, the durable queue behind Run for code fences. Private user data with 24h retention; see `docs/03_DATA_MODEL.md` §10.6 | Yes | No |
| `0028_dusty_mojo.sql` | Adds `users.unrestricted_uploads_allowed` (default `false`), the admin grant to upload any file type | Generated | No |
| `0031_thick_betty_brant.sql` | Adds `deployment_settings.asset_maintenance_started_at` (run lease), `asset_maintenance_ran_at`, and `asset_maintenance_result` (jsonb) for the daily asset cleanup | Generated | No |
| `0030_oval_moondragon.sql` | Adds `asset_uploads`, one row per in-flight direct-to-R2 multipart upload (R2 upload id, part plan, target document, 24h expiry) | Generated | No |
| `0039_drop_user_allowance_columns.sql` | Drops `users.storage_quota_bytes` and `users.unrestricted_uploads_allowed` (moved to tiers in `0038`) | Generated | No |
| `0038_user_tiers.sql` | Adds `user_tiers` (one default via partial unique index) and `users.tier_id`/`storage_quota_override_bytes`/`unrestricted_uploads_override`; backfills a default "Standard" tier at the most common existing quota and turns differing quotas and existing grants into overrides | Generated + hand-written backfill | No |
| `0037_clear_maestro.sql` | Adds `asset_share_links` (one target via check constraint; one live link per target via partial unique indexes) | Yes | No |
| `0036_happy_zemo.sql` | Adds `assets.duration_ms` and `deployment_settings.video_max_upload_bytes` | Yes | No |
| `0035_faithful_annihilus.sql` | Adds `assets.taken_at` (EXIF date taken, camera wall clock stored as UTC) | Yes | No |
| `0034_steep_plazm.sql` | Adds `asset_folders` (media folder tree; live sibling names unique case-insensitively) and `assets.folder_id`/`assets.trashed_via_folder_id` | Yes | No |
| `0033_rapid_karma.sql` | Adds `assets.rendition_status` (`none`/`ready`/`failed`, default `none`) and `assets.rendition_version` for thumbnail/display renditions | Yes | No |
| `0032_small_gressill.sql` | Adds `assets.trashed_at` and `assets_status_trashed_at_idx` for the asset Bin (`status = 'trashed'` needs no enum change: the column is text) | Yes | No |
| `0029_clear_golden_guardian.sql` | Adds `deployment_settings`, a single-row table (`id = true` check) for admin-edited deployment settings; first use is the per-upload size caps | Generated | No |

Schema notes:

```txt
- `db/schema.ts` currently defines Auth.js tables, documents, document_permissions, document_share_links, document_collab_states, document_extension_states, user_settings, user_extension_settings, document_versions, friend_requests, friendships, official_docs, assets, document_assets, tags, tag_aliases, document_metadata, document_tags, asset_tags, content_likes, content_views, folders, folder_permissions, snippets, document_snippets, mcp_clients, mcp_auth_codes, mcp_tokens, embed_boot_token_uses, services, groups, group_members, and service_tokens.
- `users.name` is used as the free-form nickname; `users.username` is unique and normalized lowercase; `users.profile_completed_at` records onboarding completion; `users.role` supports `user`/`admin`.
- `users.banned_at`, `users.banned_until`, and `users.ban_reason` store moderation state. `banned_at` with no `banned_until` is treated as permanent.
- Friendships, document ownership, document permissions, sessions, and accounts all reference `users.id`, not `username`, so username changes do not migrate relationship rows.
- `documents.markdown` is the canonical editor/viewer/public rendering source.
- Document frontmatter metadata is parsed by `lib/content-metadata.ts` and mirrored into `document_metadata` plus `document_tags` by `server/content-metadata.ts`. Supported indexed fields are `tags`, `aliases`, `summary`, `status`, and `project`, plus the page's look, `icon` (an emoji) and `cover` (`asset:<id>`) into `document_metadata.icon`/`cover_asset_id` (migration 0040; `parseDocumentAppearance`); flow lists (`[a, b]`) read as lists; unknown YAML frontmatter keys stay in Markdown but are not indexed in V1. Live mode exposes these fields through a compact Properties block that rewrites YAML frontmatter and hides the leading frontmatter block, Source mode keeps raw frontmatter editable for advanced/unknown keys, and `MarkdownDocument` strips frontmatter from rendered output.
- `folders.default_tags` holds normalized tag slugs that every document in the folder inherits, subfolders included. Inherited tags are **never written into a document's Markdown** — `lib/folder-tags.ts` resolves the ancestor chain and `server/content-metadata.ts` unions them into `document_tags` at sync time, so search/gallery see them while the document body stays the author's own text. Any mutation that changes a document's ancestry (folder default tags, folder move, document move, folder delete) must re-sync the affected documents; `server/folders.ts` owns those call sites via its `resyncDocumentTags` helper.
- Tags are global canonical records. Tag input is space-separated (`forest research pine_forest`), and multi-word tags use underscores. V1 categories are `general`, `topic`, `person`, `place`, `project`, and `technical`; aliases are stored in `tag_aliases` for admin-managed future merge/alias tools.
- `documents.content` has been removed from the Drizzle schema and will be dropped by migration `0005_high_captain_midlands.sql`.
- `document_collab_states.yjs_state` stores compact binary Yjs state for collaboration rooms. The collab service loads this before falling back to `documents.markdown`, which prevents reconnects from merging identical plain text as separate CRDT items and duplicating the document.
- Non-collab Markdown overwrites and restores delete the corresponding `document_collab_states` row so future collab sessions reseed from the latest Markdown instead of stale Yjs state.
- `document_extension_states` stores non-Markdown trusted extension state keyed by `(document_id, extension_id, state_key)`. State rows are JSONB with `private`, `public`, or `editor-only` visibility. Use `server/document-extensions.ts` for permission checks; do not query these rows directly from UI routes.
- `user_settings` stores signed-in user app preferences by `(user_id, namespace, key)`. Accepted namespaces are `appearance`, `editor`, `workspace`, `files-assets`, `hotkeys`, and `advanced`; values are object-shaped JSON and must go through `server/user-settings.ts`.
- Current modal preference keys are `appearance/theme`, `workspace/defaults`, `editor/defaults`, `files-assets/defaults`, `hotkeys/defaults`, `workspace/core-features`, and `advanced/defaults`.
- `user_extension_settings` stores per-user trusted built-in extension enablement and settings by `(user_id, extension_id)`. Extension ids are validated server-side; registry-backed schema validation will be added with the extension browser.
- `server/user-settings-actions.ts` validates extension ids against `getInstalledExtensionIds()` (`lib/extension-host/manifests.ts`) and validates extension settings through the registered schema before writes.
- Authenticated client extensions should use `components/extensions/use-document-extension-state.ts`, which reads through `server/document-extension-actions.ts` and debounces object-shaped JSON writes. The first runtime is non-realtime; future collaborative extension state should use an explicit Yjs-owned design instead of ad hoc polling.
- `MarkdownEditor` wraps the editor column in `DocumentOverlayHost`, giving trusted document-state extensions a stable absolute-positioned overlay layer while keeping the Markdown editor and toolbar layout unchanged.
- `document_versions` stores full Markdown checkpoints for recovery. Automatic checkpoints are batched to at most one every 10 minutes per document unless a save changes the body size by at least 2,000 characters or 25%.
- `official_docs` stores admin-authored Markdown docs with `draft`, `published`, and `archived` statuses. Public docs routes only read published rows.
- `official_docs.category` and `official_docs.sort_order` drive the public docs sidebar grouping and order. Published docs sort by category, sort order, then title.
- `content/docs/**/*.md` stores repo-backed canonical docs with frontmatter (`title`, `slug`, `category`, `order`, `public`). Repo docs are merged with DB docs in the public/admin docs UI. The Assets category currently includes asset library, asset metadata/search, and asset embed/layout docs; guide examples intentionally include rendered Markdown snippets so the docs show both source syntax and output shape.
- Repo docs own their slugs. DB docs with a slug collision are hidden from public docs and cannot be saved until the slug changes.
- Owners are stored both as `documents.owner_id` and as an owner row in `document_permissions`.
- `document_share_links` stores one stable revocable share link per document. Link access is dynamic and does not create a `document_permissions` row. Updating link settings reuses the same URL while changing enabled/scope/role access. `anyone` links are read-only; `members` links may be viewer or editor, but editor access requires a signed-in Vault account and does not grant sharing/publishing/deleting rights.
- `/api/health` uses `select 1` and does not require any application tables.
- Wiki-link metadata is derived from document Markdown at read time. Resolved wiki maps include headings, Obsidian-style block anchors (`^block-id`), and hidden Vault regions (`<!-- vault-region id="..." -->`), so links and embeds can target a specific heading, block, or region without schema changes. Vault regions marked `foldable` render as collapsible disclosure blocks; `collapsed` makes them initially closed.
- Wiki links support explicit namespaces: `doc:<uuid>` for readable app documents, `guide:<slug>` for official documentation pages, and `public:<slug>` for published user documents. The authenticated completion API merges readable documents, official guides, and published documents; public-document suggestions show the publisher username.
- `asset_uploads` holds in-flight direct uploads, keyed by the pending asset's id. Its asset row is `status = 'pending'` with the declared size already reserved in `users.storage_used_bytes`; complete/abort claim the row by deleting it, so they cannot both run. Expired rows (24h) are swept when the owner next starts an upload, and the bucket lifecycle rule from `npm run assets:configure-bucket` aborts the R2 side after 2 days. `recalculateUserStorage` and `assets:repair-quota` count pending assets that still have an upload row.
- Asset lifecycle (`lib/asset-lifecycle.ts`): `pending → ready ⇄ trashed → deleted`. An owner's delete moves the asset to the **Bin** (`status = 'trashed'`, `trashed_at` set): bytes, quota, tags, `document_assets` links and stored visibility are kept, and because nearly every read path gates on `status = 'ready'`, a binned asset vanishes from embeds, gallery, search, completions and MCP without those queries knowing about the Bin. Only its owner can read its bytes (always `Cache-Control: private`). Restore flips it back to `ready`. Delete forever (only from the Bin), Empty Bin, admin moderation delete (from `ready` or `trashed`), and the Bin purge all go through `permanentlyDeleteAssets` in `server/assets.ts`: one conditional `UPDATE … WHERE status IN (allowed sources) RETURNING`, then link removal and quota release for exactly the returned rows in the same transaction, then best-effort R2 deletes. Quota and the orphan sweep count `trashed` as stored (`recalculateUserStorage`, admin storage stats, `scripts/reconcile-assets.mjs`). `server/asset-maintenance.ts` first deletes for good anything binned more than `ASSET_LIMITS.binRetentionDays` (30) ago (batches of 200, at most 50 per run), then cleans up the rest: rows `deleted`/`failed` for more than `ASSET_LIMITS.deletedAssetRetentionDays` (30) are hard-deleted (tags, links, likes and views cascade), and bucket objects under `users/` that no `ready`/`pending` asset references and that are older than `ASSET_LIMITS.orphanGraceMs` (6h) are deleted (`ready`, `pending` and `trashed` assets all count as references; a rendition key counts only at the version its asset records as `ready`). The same run then renders renditions for up to 300 images that have none (`backfillRenditions`, 10-minute budget).
- `assets.kind` now includes `video` (sniffed MP4/M4V/MOV/WebM, capped by `video_max_upload_bytes`, default 2 GiB). Video renditions come from a poster frame, stored at the then-current version and served at that version (`servableRenditionVersion`): normally the uploader's browser captures it (`POST /api/assets/:id/poster`); when the browser can't decode the video (Motion-JPEG MOVs from older digicams, some HEVC), `POST /api/assets/:id/poster?generate=1` has the server take one with ffmpeg (`server/video-frames.ts` reads the object over a short-lived signed URL with byte ranges, demuxer fixed by MIME, HTTP-only protocols, timeout and output caps; `ensureServerVideoPoster` in `server/asset-renditions.ts` shares the 2-slot rendition queue). The viewer asks for one when a video won't play, and the daily backfill covers videos over an hour old with no poster. An unreadable file is marked `failed` for the version; a missing ffmpeg records nothing. `assets.duration_ms` is the browser's or ffprobe's measurement, clamped.
- `asset_share_links`: see `server/asset-share-links.ts`. No token column: tokens are derived (`lib/share-token.ts`). `GET /api/assets/:id/content?s=<token>` authorizes by the link alone; renditions always, originals only with `allow_download` (videos may stream without it, never with `download=1`). Revoked/expired links, banned owners and binned targets all 404. `/s/` is disallowed in `robots.txt` and `noindex`.
- `assets.taken_at` is filled by the rendition render (`RENDITION_VERSION` 2) from EXIF; it is the camera's wall clock stored as UTC, so the UI formats it with `timeZone: "UTC"`. The media library's view format is the user setting `files-assets/media-library` (`{ view }`, `setMediaLibraryViewAction`), a row separate from `files-assets/defaults` because the settings form rewrites that one wholesale.
- Media folders (`asset_folders`, `lib/asset-folders.ts`, `server/asset-folders.ts`) are a tree separate from document `folders`, owner-only for now. Binning a folder bins its live subtree eagerly: descendant folders and `ready` assets become `trashed` with `trashed_via_folder_id` = the binned folder, so nothing inside a binned folder is ever live and `ready`-gated reads need no tree walk. The Bin lists only rows with no marker; folder restore restores exactly the marked rows. `liveFolderOrRoot` (in `server/assets.ts`) moves an asset to the root whenever it becomes `ready` (restore, upload completion) into a folder that is no longer live. Empty Bin and the 30-day purge delete binned folder rows after their assets. Assets restored or uploaded keep `folder_id`; quota is unaffected by folders.
- Image renditions (`lib/asset-renditions.ts`, `server/asset-renditions.ts`): `assets.rendition_status`/`rendition_version` record the last attempt; `width`/`height` hold the EXIF-oriented size once rendered. Thumbnail (≤640×1920) and display (≤2048) WebP copies are stored at `users/<owner>/renditions/<asset>/v<N>/<name>.webp`, made after upload (`after()`), on first `?r=` request, or by the daily backfill. They are not counted in quota, carry no EXIF/GPS, and are deleted with the asset. `GET /api/assets/[id]/content?r=thumb|display&v=<N>` serves them behind the original's permission check (`private, max-age=3600` unless public); 404 when an asset has none, 503 when storage failed. Library/Bin/side-panel/gallery/picker lists carry `thumbUrl`/`displayUrl` (null for non-images and failed renders) from `buildAssetRenditionUrls`; `url` stays the original for Open/Download/Copy link. Document image embeds (read, public, share and Den views, and Live mode) use the display copy too: `AssetResolution.displayUrl`, built by `listAssetResolutionsForDocument`/`resolveEmbeddableAssetForDocument` through the same `?doc=` grant, null for non-images or failed renders (then the original); Live widgets fall back to the original if the display copy fails to load. That covers failed R2 deletes, objects of deleted accounts (their rows cascade away but nothing deleted the files), and single-request uploads that died after writing. It runs about daily from `instrumentation.ts` (production only, hourly check, lease on the `deployment_settings` row so one process runs it), and from Admin → Assets → Storage cleanup → Run now, which also shows the last result.
- `deployment_settings` holds deployment-wide settings admins edit at runtime (one row, `id = true`, created on first save). Its nullable `image/pdf/file_max_upload_bytes` columns override the `ASSET_LIMITS` defaults; `lib/upload-limits.ts` resolves them and clamps to `uploadCeilingBytes`, and `server/deployment-settings.ts#getUploadLimits` reads them on every upload. Edited via `updateUploadLimitsAction` (`server/assets-admin.ts`) from `components/admin/UploadLimitsForm.tsx` on `/dashboard/admin/assets`.
- `users.storage_used_bytes` tracks stored bytes. The quota is not on the user row any more (since `0038`/`0039`): it comes from allowance tiers (`user_tiers`). The effective quota and "upload any file type" grant are the user's override (`storage_quota_override_bytes`, `unrestricted_uploads_override`), else their tier's (`tier_id`), else the default tier's (`tier_id` null = follow the default, which is where new signups land). `server/user-tiers.ts` builds these as SQL (`effectiveStorageQuotaSql`, `effectiveUnrestrictedUploadsSql`, `userAllowanceColumns`) used by `reserveUserStorage`, the asset user loaders and the admin lists, so a tier edit applies on each user's next upload. `ASSET_LIMITS.defaultUserStorageQuotaBytes` (50 MiB) is only the fallback if no tier is the default. Admins manage tiers on `/dashboard/admin/tiers` and per-user tier/overrides in the Users sheet (blank quota or "From tier" = inherit).
- `assets.kind` is `image`, `pdf`, or `file`. `file` is anything outside the sniffed image/PDF allow-list and is only accepted from users whose effective unrestricted-uploads grant is on (tier or per-user override).
- `assets` stores private-by-default uploaded object metadata, ownership, R2 bucket/key, MIME detection data, size, checksum, visibility, and upload status. R2 stores bytes; Postgres owns identity, quota, and authorization metadata.
- `document_assets` links assets to documents without duplicating object bytes. The current upload route creates this link when uploading from a document editor; document saves and collaboration stores remove links for assets no longer embedded in the Markdown source.
- `asset_tags` links assets into the same global tag vocabulary as documents. The asset PATCH route accepts optional tag arrays and syncs them through `server/content-metadata.ts`; the asset library can edit tags and includes tags in local library filtering.
- Search query parsing lives in `lib/content-search-query.ts`. Bare words are ANDed across searchable text fields and exact tag matches, while `tags:`/`tag:` consumes a space-separated tag run until another known token. Current known tokens are `tags:`, `tag:`, `kind:`, `type:`, `owner:`, `visibility:`, and `sort:`.
- `/api/tags/completions?q=&scope=mine|public` returns tag suggestions with asset/document counts. `scope=public` only counts public docs/assets. `scope=mine` requires auth and counts owned assets plus owned/shared readable docs. Normal autocomplete hides zero-use canonical tags so stale spam is not encouraged. `components/tag-autocomplete-input.tsx` powers both document Properties tags and asset metadata tags with cursor-local space-separated insertion.
- `/dashboard/admin/tags` lets admins create/edit canonical tags, add/remove aliases, review document/asset counts, filter deletable unused tags, bulk delete unused tags, and delete tags only when they have no document links, asset links, or aliases.
- `/api/content/search?q=` backs the workspace Ctrl/Cmd+K palette. It requires an active user, searches owned docs, shared docs, public docs, owned assets, and official guides, and uses the same parser/matcher as gallery and asset-library search. Result priority is owned docs, shared docs, guides, owned assets, then public docs. Documents filed in a hidden folder are left out (see the next bullet).
- Hidden folders (2026-12-06, `docs/30_AGENT_KNOWLEDGE_BASE_PLAN.md`): a folder whose name starts with `.` is hidden, with everything beneath it (`isHiddenFolderName`, `collectHiddenFolderIds`, `withoutHiddenFolderDocuments` in `lib/folder-paths.ts`). Hidden means left out of the quick surfaces only: Recent and the search box on the new tab page (server props in `app/(workspace)/workspace/page.tsx` and the live tree in `WorkspaceNewTab.tsx`) and the Ctrl/Cmd+K search. The Files panel, the Search panel, the palette's recently opened pages and every MCP tool still include them. The name is the only marker; there is no schema column.
- Public gallery search passes parsed metadata filters into `listPublicDocuments` and `listPublicAssets`, which push public visibility, owner, kind, title/body, frontmatter, and tag checks into SQL before stats are hydrated.
- Public content interactions live in `content_likes` and `content_views`. Likes require a signed-in user and only attach to public documents/assets. Views are daily unique-ish by signed-in user id or hashed anonymous request headers. `server/content-interactions.ts` scores all-time content as `likes * 4 + views` and trending content as seven-day `recent_likes * 5 + recent_views`; `sort:score` and `sort:trending` use those separate stats.
- `mcp_clients`/`mcp_auth_codes`/`mcp_tokens` back the self-hosted OAuth authorization server (`lib/mcp/oauth.ts`) originally built for `/api/mcp`; the Den embed bridge (`docs/DEN_EMBED_BRIDGE.md`) reuses the same store and `resolveAccessToken` for `/api/me` and every `/api/embed/**` route rather than standing up a second auth mechanism.
- An MCP "grant" is one `mcp_clients` row acting for one user: its tokens rotate hourly (each refresh revokes the old `mcp_tokens` row and inserts a new one), so rate limits, usage and Revoke work on `clientId + userId`, never on one token. Settings → Connected apps lists grants with at least one unrevoked row whose refresh token has not expired. Per-call usage is in memory only (`lib/mcp/usage.ts`, no schema change); the newest token's `created_at` is the durable "last active" hint.
- `embed_boot_token_uses` is a single-use ledger, not a session store: it only ever holds a redeemed token's `jti` + `documentId` + `expiresAt`. The boot token itself is a signed, stateless HMAC value (`lib/embed-boot-token.ts`, TTL ≤60s) carrying `{ jti, documentId, vaultUserId }`; `server/embed.ts`'s `consumeEmbedBootToken` verifies it and inserts the `jti` in one step (`onConflictDoNothing`), so a replay (including a page refresh of `/embed/editor/[docId]`) fails closed. Rows past `expiresAt` are opportunistically deleted on the next consume call instead of via a cron job.
- `documents.owning_group_id` (nullable, `onDelete: "set null"`) is a group-owned document's ownership unit. Its structural `documents.owner_id` is always the owning service's `principal_user_id` — never a human — forced by `owner_id` being `NOT NULL` + `onDelete: "cascade"` to `users`; pointing it at a human would let that user's account deletion cascade-delete the group's document. `services.principal_user_id` uses `onDelete: "restrict"` (the only `users.id` FK in the schema that isn't `cascade`) specifically to make that impossible: deleting a principal user is blocked outright rather than silently destroying every document its groups own.
- `groups.service_id` is nullable by design (a plain, non-service group is a reserved future direction — the `workspace`-visibility direction docs/03 §2 already anticipates — but nothing creates one today). `groups.deleted_at` is a soft delete matching `documents`/`folders`/`assets`.
- `group_members` grants `editor` (never more) on its group's documents through `getDocumentAccess` (`lib/permissions.ts`) as a third "at most editor" source alongside direct `document_permissions` and folder inheritance. **The one thing that makes revocation actually work**: `scripts/collab-server.mjs`'s `onAuthenticate` hand-maintains a SQL twin of this exact check (a `group_members` `EXISTS` clause) so a removed member loses collaborative edit access on their next room reconnect, not just when their room token eventually expires. The two must be kept in agreement by hand — there is no shared code path between the TypeScript and the raw-SQL collab server.
- `service_tokens.token_hash` stores only a SHA-256 hash (`lib/service-tokens.ts`), mirroring `mcp_tokens`/`resolveAccessToken`; the plaintext is generated and shown exactly once, at mint time (`scripts/seed-service.mjs`), and is not recoverable afterward. A service token authenticates the *service itself* (Den, or any future integrator) for the owner-op APIs under `/api/embed/groups` and `/api/embed/documents` — distinct from a user's OAuth bearer, which only ever acts within that user's own permissions (docs/DEN_EMBED_BRIDGE.md "Two-tier trust").
```

---

## 6. Auth Implementation

Current auth status:

```txt
Implemented structurally; real GitHub/Google login still requires OAuth credentials in `.env.local`.
```

Provider(s):

```txt
GitHub
Google
```

Important files:

| Path | Purpose |
|---|---|
| `auth.ts` | Auth.js config, provider, adapter, session callback |
| `app/api/auth/[...nextauth]/route.ts` | GET/POST route handlers |
| `app/login/page.tsx` | Sign-in UI and GitHub/Google sign-in actions |
| `app/banned/page.tsx` | Active-ban landing page for signed-in banned users |
| `server/dev-auth.ts` | Dev-only local sign-in action |
| `server/authz.ts` | Shared active-user/admin gates backed by the current database row |
| `app/dashboard/page.tsx` | Compatibility redirect to `/workspace` |
| `types/next-auth.d.ts` | Adds `session.user.id` to TypeScript session type |

Session shape:

```ts
session.user.id: string
session.user.email?: string | null
session.user.name?: string | null
session.user.image?: string | null
```

Known auth caveats:

```txt
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AUTH_SECRET`, and `NEXTAUTH_URL` must be set in `.env.local` before all real sign-in providers will work.
- GitHub OAuth app callback for local dev must be `http://localhost:3000/api/auth/callback/github`.
- Google OAuth app callback for local dev must be `http://localhost:3000/api/auth/callback/google`.
- The provider config uses placeholder fallback strings only so builds succeed before secrets are configured; those are not valid credentials.
- Provider-account linking is conservative; do not enable automatic cross-provider email linking without a security review.
- `/dashboard/settings` shows connected OAuth providers and lets an already signed-in user connect a missing provider. This uses Auth.js' safe link path, where the OAuth account is linked to the current authenticated `users.id`.
- If a signed-out user tries an unlinked OAuth provider with an email already used by another provider, Auth.js redirects to `/login?error=OAuthAccountNotLinked`; the login page explains that the user should sign in with the original provider and connect the new provider from settings.
- `auth.ts` uses a development-only fallback `AUTH_SECRET` so logged-out auth routes can run locally before `.env.local` exists. Production must provide a real `AUTH_SECRET`.
- In non-production, `/login` shows dev-only database-session login buttons for `dev.owner@vault.local` and `dev.collaborator@vault.local`; set `ENABLE_DEV_LOGIN=false` to hide them.
- After login, users without `profile_completed_at`, `username`, or nickname are redirected to `/onboarding`.
- `/dashboard/settings` lets users change nickname and username. Username availability is checked through `/api/users/username-availability`, rechecked by `updateProfileAction()`, and finally enforced by the database unique constraint.
- `requireActiveUser()` reads the current `users` row and redirects active bans to `/banned`; document, friend, profile, and official-doc mutations use this gate or `requireAdmin()`.
- `requireAdmin()` reads `users.role` from the database on each request. Admin role changes do not depend on session refresh.
- Admins cannot ban themselves or demote their own account through the admin UI actions.
- `/login` states that signing in accepts the Terms and Conditions, links to `/terms`, and points to `/privacy`; legal pages render `content/legal/terms.md` and `content/legal/privacy.md`.
- MCP OAuth AS (docs/15): `/oauth/authorize` validates the request and the client (`resolveAuthorizingClient`) before anything else and shows an error screen, never a redirect, for an unknown client or an unregistered or unsafe redirect URI; the consent screen names the app as self-reported ("Name not verified"), where it returns to, what it can do and the signed-in account. Its server action re-validates everything, requires a non-banned user (`requireActiveUser`) and is limited to 20 submissions per user per 10 minutes. `/oauth/register` refuses unsafe redirect URIs (`invalid_redirect_uri`) and is limited to 20 per address per hour; `/oauth/token` to 60 per address and 30 per `client_id` per minute (429 + `Retry-After`) and sends `Cache-Control: no-store`.
```

Manual auth tests performed:

| Test | Result | Date |
|---|---|---|
| Logged-out `/dashboard` redirects to `/login` | Passed | 2026-05-26 |
| `/login` renders | Passed | 2026-05-26 |
| `/api/auth/session` returns `null` when logged out | Passed | 2026-05-26 |
| Auth tables exist after migration | Passed | 2026-05-26 |
| Dev login creates normal database session | Pending manual browser check | 2026-05-31 |

---

## 7. Permission Model Implementation

Current permission status:

```txt
Implemented for document read/edit/share/delete/publish checks.
```

Roles currently supported:

```txt
owner
editor
viewer
```

Important files:

| Path | Purpose |
|---|---|
| `lib/permissions.ts` | Permission helpers, once created |

Current permission helpers:

```txt
getDocumentAccess(userId, documentId)
canReadDocument(userId, documentId)
canEditDocument(userId, documentId)
canShareDocument(userId, documentId)
canDeleteDocument(userId, documentId)
canPublishDocument(userId, documentId)
```

Rules currently enforced:

| Rule | Enforced? | Where |
|---|---:|---|
| Owner can read own document | Yes | `lib/permissions.ts`, `server/documents.ts` |
| Owner can edit own document | Yes | `lib/permissions.ts`, `server/documents.ts` |
| Editor can edit shared document | Yes | `lib/permissions.ts`, `server/documents.ts` |
| Viewer can only read shared document | Yes | `lib/permissions.ts`, document route renders read-only |
| Unauthorized users cannot read private docs | Yes | `getDocumentForUser()` returns null and route calls `notFound()` |
| Only owner can share | Yes | `shareDocumentAction()`, role update/remove actions |
| Share links grant dynamic read/edit access | Yes | `getDocumentByShareLink()`, `/share/[token]`, optional `shareLinkId` save checks |
| Only owner can publish | Yes | `publishDocumentAction()`, `unpublishDocumentAction()` |
| Group member gets editor (never more) on the group's documents | Yes | `lib/permissions.ts` `isMemberOfGroup()`; SQL twin in `scripts/collab-server.mjs` `onAuthenticate` |
| Group membership never grants share/delete/publish | Yes | `getDocumentAccess`: `canShare`/`canDelete`/`canPublish` stay tied to `isDocOwner` (direct `document_permissions` role), untouched by the group branch |

Known permission caveats:

```txt
- No current share-link permission caveat. Temporary members-editor link access is dynamic and works for both normal saves and Yjs collaboration while the link is active.
- Group membership revocation (Den embed bridge) is connect-time only: an already-open collab socket for a removed member keeps editing until their next reconnect, since immediate socket disconnection would need a separate admin channel into the Hocuspocus service. Deliberately deferred (docs/01_PROGRESS_TRACKER.md Phase 20, "Future work: immediate collab revocation on member removal").
```

Manual permission tests performed:

| Test | Result | Date |
|---|---|---|
|  |  |  |

---

## 8. Document System

Current document status:

```txt
Basic private document CRUD, sharing, and public publishing are implemented.
```

Document storage format:

```txt
Markdown text in `documents.markdown`
```

Important files:

| Path | Purpose |
|---|---|
| `db/schema.ts` | `documents` and `document_permissions` tables |
| `server/documents.ts` | Create, update, archive, history, sharing, list, and fetch document functions |
| `app/workspace/page.tsx` and `components/workspace/WorkspaceFileBrowser.tsx` | Workspace new-tab page, compact document list, and create form |
| `app/docs/[docId]/page.tsx` | Protected editor/viewer route |
| `lib/markdown.ts` | Shared Markdown limits |

Current document actions:

```txt
createDocumentAction()
saveMarkdownDocumentAction()
saveDocumentTitleAction()
createManualDocumentVersionAction()
restoreDocumentVersionAction()
archiveDocumentAction()
shareDocumentAction()
shareDocumentWithFriendAction()
updateCollaboratorRoleAction()
removeCollaboratorAction()
updateDocumentShareLinkAction()
publishDocumentAction()
unpublishDocumentAction()
listDocumentsForUser()
listSharedDocumentsForUser()
listPublicDocuments()
listDocumentVersionsForUser()
getDocumentForUser()
getDocumentForUserWithOptionalShareLink()
getDocumentByShareLink()
getPublicDocumentBySlug()
```

History behavior:

```txt
- Automatic history stores the previous document state before an overwrite.
- Normal saves and title saves create batched `reason = auto` checkpoints.
- Collaboration persistence creates batched `reason = collab` checkpoints.
- Users with edit access can create manual restore points from the document action panel.
- Restoring a version creates `reason = before_restore` first, then writes the selected title/Markdown back to `documents`.
- Archiving creates `reason = before_archive` before soft delete.
- The document page lists only recent checkpoint metadata/previews; restore loads the full Markdown server-side by version id.
```

Sharing behavior:

```txt
- Sharing now opens from a modal on the document page instead of the older right-side share panel.
- `shareDocumentAction()` accepts the reusable smart user search field: selected suggestions submit `users.id`, while manual entry falls back to exact username or email lookup.
- The share user picker can prioritize existing friends while still searching all registered users.
- Reusable user-search suggestions only render while the input is focused, so stale suggestion popovers do not cover the share modal after focus moves elsewhere.
- Sharing still checks `canShareDocument()` server-side and stores collaborator relationships by `users.id`, not username/email.
- Collaborators are displayed as compact thin access rows in the share modal. Owner rows cannot be removed or downgraded.
- `updateDocumentShareLinkAction()` lets owners enable, disable, or change the access level of one stable copyable link. Modes are off, anyone-viewer, members-viewer, and members-editor.
- Link setting updates revalidate the document route without redirecting, so the share modal can stay open after saving link settings.
- `/share/[token]` renders read-only access for anonymous visitors when allowed and emits OpenGraph/Twitter metadata plus `/share/[token]/og` preview images for anonymous-readable links. Signed-in Vault members opening a members-editor link are redirected into `/docs/[docId]?share=...`, where saves and collaboration room access are authorized by the share link instead of a permanent permission row. Sign-in-only viewer links keep generic metadata to avoid leaking private document titles/snippets.
```

Current routes:

| Route | Status | Purpose |
|---|---|---|
| `/` | Implemented | Public homepage/app shell |
| `/login` | Implemented | GitHub/Google OAuth sign-in |
| `/api/auth/[...nextauth]` | Implemented | Auth.js handlers |
| `/api/health` | Implemented | App and database health check |
| `/healthz` | Implemented | App-only lightweight health check |
| `/dashboard` | Protected placeholder | Server-side auth guard redirects logged-out users to `/login` |
| `/dashboard/friends` | Implemented | Friend request and friend list page |
| `/dashboard/settings` | Implemented | Account/settings page |
| `/docs/[docId]` | Implemented | Protected document editor/viewer |
| `/public/[slug]` | Implemented | Public read-only document page |
| `/share/[token]` | Implemented | Copyable document share-link route |

Known document caveats:

```txt
-
```

---

## 9. Editor Implementation

Current editor status:

```txt
Markdown editor implemented with CodeMirror, debounced autosave, manual save, toolbar syntax insertion, Read/Live/Source modes, and production-confirmed Y.Text collaboration.
```

Editor library:

```txt
CodeMirror 6 through `@uiw/react-codemirror`
```

Important files:

| Path | Purpose |
|---|---|
| `app/docs/[docId]/page.tsx` | Protected editor/viewer route |
| `components/markdown/MarkdownEditor.tsx` | Editable Markdown document component |
| `components/markdown/MarkdownToolbar.tsx` | Markdown syntax toolbar |
| `components/markdown/MarkdownDocument.tsx` | Markdown renderer; the editor's Read preview can supply a task-toggle callback, while viewer/public renders remain read-only |
| `lib/markdown.ts` | Shared Markdown limits |
| `lib/wiki-links.ts` | Obsidian-style wiki-link parsing/rendering helpers |

Supported editor features:

| Feature | Supported? |
|---|---:|
| Paragraph | Yes |
| Heading | Yes |
| Bold | Yes |
| Italic | Yes |
| Bullet list | Yes |
| Ordered list | Yes |
| Code block | Yes |
| Blockquote | Yes |
| Link | Partial |
| Wiki document links | Preview/view/public rendering slice |
| External image wiki embeds | Yes, `![[https://...]]` in renderer |
| Obsidian-style callouts | Yes |
| Read-only mode | Yes |
| Save status | Saved/saving/unsaved/error status |
| Autosave | Yes |
| Read/Live/Source modes | Yes |

In the editor's Read preview, task checkboxes are clickable, including duplicate lines, loose/nested lists, same-document regions, and task lines with asset embeds. `lib/tasks/read-source.ts` maps the original task sequence to the transformed render source; wiki and directive splits preserve starting line offsets, and regions inherit the containing document's handles. A transform that cannot be matched safely leaves ambiguous boxes disabled. `toggleReadCheckboxAction` in `server/tasks.ts` authenticates and sends the original line through `applyTaskChange`/`withLiveDocumentText`, which checks edit access and rejects a changed line. The Tasks setting controls whether completing it stamps `:done[today]`; ordinary Markdown checkboxes still toggle when Tasks is off. Viewer/public/share/embedded previews have no toggle callback.

Task priority is portable Markdown: `:priority[high]`, `:priority[medium]`, or `:priority[low]`, absent for none. `parseTasks` reads the first valid field on the task line, preserves unknown values in text, and skips inline code. `planTaskEdit` sets/clears priority with minimal text edits and removes duplicates. The index stores priority; migration `0026_free_lester.sql` adds the nullable column and invalidates only index stamps. Task menus and detail controls write through existing permission-checked live actions. Priority badges appear in workspace lists, document panels and query blocks; Live and Read chips render with Tasks disabled. Equal dates/times sort high, medium, low, then none. `vault.tasks.setTaskPriority` uses the SDK task service, and `listTasks` includes priority. Authenticated browser verification remains.

Recurrence uses portable `:repeat[daily/weekly/monthly/yearly]` (one value), `every N days/weeks/months/years` for a fixed schedule, or `after N ...` from completion (N 1?365). `lib/tasks/recurrence.ts` validates rules and computes the first future slot, retaining month/leap-day anchors (`monthly on 31`, `yearly on 02-29`). `document-edit.ts` marks the completed occurrence, removes archived repeat fields and inserts one new task item with its notes/checklist. New completed subtasks reset; unfinished old children are cancelled while their new copies remain open, and dates shift with the parent. The outer repeating checklist owns nested cadence. Source-typed completion and Tasks-disabled toggles do not spawn. Server task writes serialize through `lib/document-write-lock.ts` (a separate max-four Postgres connection pool, so a held lock never starves the main pool, `DATABASE_POOL_MAX`, default 4); the permission-checked collaboration writer and exact-source guard remain authoritative. Live recurring checkboxes delegate through a facet to the server handler; workspace errors are visible in Live and Read. Embedded editors without that handler only toggle. Ordinal-changing completions invalidate queued page/sidebar writes and refresh; later writes use source references. Agent callers must list again after a recurring completion. Indexed `repeat` comes from migration `0027_wonderful_microchip.sql`, applied locally; the SDK adds `setTaskRepeat`. Authenticated browser verification remains.

Workspace task writes (2026-10-15) all go through one operation: `runTaskOperationAction` → `runTaskOperation` (`server/tasks-data.ts`) applies a field change, a text edit (`{type:"text"}` keeps the line's fields), a delete (whole item: note + subtasks) or a move (append dedented to an editable target, restore sources on failure) to one or many tasks, one collaboration write per document, bottom-up; stale lines are skipped and counted. Deletes and moves return an Undo record for `undoTaskOperationAction`. On the client every surface (sidebar, Tasks page, home Today, document panel, `:::tasks` rows) calls `runTaskWrite` (`lib/tasks/task-writes.ts`): one tab-wide queue, shared optimistic patches keyed by document + exact line text (`lib/tasks/optimistic.ts`), toasts with Undo. Lists merge the open editor's live parse (`lib/tasks/overlay.ts`, published by `MarkdownEditor` through `usePublishLiveTasks` when Tasks is on; personal lists only for `ownedByViewer`). The shared row/menu are `components/tasks/TaskRow.tsx` / `TaskActionsMenu.tsx`; `MoveTasksDialogHost` and `QuickAddTaskDialogHost` (`global.quickAddTask`, default `Mod-Alt-t`) are mounted once by `VaultWorkspaceShell` with `LiveTaskEvents`. Agent actions add `setTaskText`, `deleteTask`, `moveTask` via the SDK task service's `change`/`remove`/`move`.

Quick capture uses the Tasks extension's `captureTarget` setting (`inbox` by default, or `daily-note`). Daily-note capture reuses an owned root document titled with the caller's local `YYYY-MM-DD` day, creating a private one with owner permission if absent. `resolveDailyNoteDocument` in `server/tasks-data.ts` locks the owner row in a transaction so simultaneous first captures converge on one document. `parseDailyCapture` gives an undated capture `:due[today]` for the agenda; an explicit due date takes precedence. The Inbox pointer is retained for switching back. Captures still use the live collaboration write path and immediate task reindex.

Known editor caveats:

```txt
- Autosave is debounced and writes through the same server-side permission checks as manual save.
- Markdown toolbar buttons insert syntax into CodeMirror source, not rich-text nodes.
- Inline toolbar buttons now toggle matching Markdown syntax off when the selected text is already wrapped.
- Bold, italic, inline-code, and link toolbar actions are object-aware: if the cursor or partial selection is inside an existing formatted Markdown object, the whole object is unwrapped; with no selection on plain text, the current word is wrapped.
- New italic formatting uses underscores so it does not collide with bold double-asterisk markers.
- Heading/list/blockquote toolbar buttons now remove or replace existing line prefixes instead of blindly stacking prefixes. Ordered-list insertion computes visible source numbers from the previous ordered item instead of always inserting `1. `.
- CodeMirror owns common formatting shortcuts in the Markdown editor: `Mod-B` bold, `Mod-I` italic, `Mod-E` inline code, `Mod-K` link, `Mod-Alt-1/2/3` headings, `Mod-Shift-8` bullet list, `Mod-Shift-7` ordered list, `Mod-Shift-9` blockquote, and `Mod-Alt-C` code fence. Toolbar button `title` text includes the matching shortcut when one exists.
- CodeMirror autocomplete is a direct dependency. `Tab` accepts the active autocomplete option before falling back to indentation behavior.
- Live mode keeps CodeMirror active and uses decorations to hide/style inactive Markdown syntax. **Rendered by default, source on intent** (2026-11-27): rendered objects (standalone images, Live blocks, `[label](url)` links, wiki links, inline images) never flip to source because the caret or a selection merely reaches them. `liveRevealField` in `components/markdown/live-blocks.ts` holds reveal *points*; an object shows source only while a point is on it and a caret is still on the object. Points come from typing that creates or changes an object's syntax (typing inside a link's visible label edits it in place without revealing), a caret landing inside hidden syntax (search jump, undo), double-click, ←/→ from a selected block's edge, or the toolbar's Edit source (`revealLiveSource`). An empty caret on a block's edge, or a selection covering it whole, *selects* it: a `vault-cm-live-object-selected` ring, the caret hidden (`vault-cm-object-caret`), and the object toolbar. Emphasis/code/heading/list/quote markers still reveal individually while the caret touches them. Hidden Markdown markers use CodeMirror replacement decorations, inactive inline/block HTML renders as sanitized preview widgets, and live-mode syntax-highlight spans are neutralized so heading hash markers do not resize or overlap while typing. Inline live HTML currently covers `a`, `abbr`, `b`, `cite`, `code`, `data`, `del`, `em`, `i`, `ins`, `kbd`, `mark`, `q`, `s`, `samp`, `small`, `span`, `strong`, `sub`, `sup`, `time`, `u`, and `var`.
- Headings, quotes and lists no longer lose all Live styling while the caret is in them (2026-11-27). `getActiveMarkdownBlockRange` used to blank the active heading (it shrank to body text) and the whole contiguous list plus any touching paragraph (`isListContinuation` matches any non-blank line); it now only covers multi-line HTML blocks, and code fences reveal their delimiters as before.
- Selected Live blocks behave as objects (`createLiveBlockNavigationKeymap`): ↑/↓ make one stop on a block and the next press leaves it (wrapped lines move by visual row first); Enter or typing opens a new line beside it instead of appending to its hidden source line (`liveObjectInputHandler`); Backspace/Delete on a selected block delete it (`deleteBlockTransaction`), and next to one they remove an empty line or select the block rather than joining text onto it. ←/→ skip over hidden link syntax so no key press is visually dead (`moveCaretVisibly` in `MarkdownEditor.tsx`).
- The Live object toolbar (`components/markdown/live-object-tools.tsx`) is a CodeMirror tooltip with a React root, like the code-fence tools: on a selected asset image it sets alignment, width preset, layout, caption and alt; on an external image, alt text and URL (rewritten in the author's `![[url|alt]]` or `![alt](url)` syntax); on attachments, Open; on asset groups, Configure; on every block, Edit source and Delete. With the caret in a rendered link label it shows the URL (edit, open, copy), Remove link and Edit source; wiki links show the resolved title and Open/Create. Every action edits the Markdown directly. The old side asset panel (`AssetEmbedControls`) now shows only in Source mode.
- Live mode suppresses source reveal while the user is mouse-dragging a text selection, and rendered live widgets are non-selectable/non-interactive so drag selection stays owned by CodeMirror instead of rendered previews jittering between source and render.
- Live mode protects inline code spans before applying bold/italic/link decorations, so Markdown inside backticks stays code instead of receiving nested preview styling. Code fence lines are also excluded from inline styling.
- CodeMirror autocomplete/tooltips are styled with Vault theme tokens in both the editor theme and global editor CSS so HTML completion popups match the dark-first UI. HTML tag completion is explicitly registered alongside Vault's custom wiki-link completion so it works in editable Source, Split, and Live modes.
- Preview/view/public Markdown rendering supports Obsidian-style wiki links through server-provided resolution maps. Canonical links use `[[doc:<uuid>|Label]]`; convenience title links like `[[Title]]` resolve only when exactly one readable document has that title. Heading fragments such as `[[doc:<uuid>#heading|Label]]`, `[[doc:<uuid>|Label#heading]]`, and `[[Title#heading]]` append rendered heading anchors to resolved document routes. Title-based heading links use the last `#` as the heading separator; document titles are not currently restricted from containing `#`, so canonical `doc:id` links are preferred when a title could be ambiguous. Ambiguous/private/unresolved links render as non-clickable styled spans. Public rendering only resolves links to `/public/[slug]` and does not expose private document IDs/routes.
- CodeMirror wiki autocomplete fetches the current readable document map from `/api/documents/wiki-links` when completion starts in either `[[...]]` links or `![[...]]` document embeds, and inserts canonical `doc:id|title` targets. Arrow keys navigate suggestions, Tab/Enter accept, Escape closes the popup, and mouse selection applies the completion. The completion is bracket-aware and fills inside an existing auto-paired `[[|]]` field without adding duplicate closing brackets; when it has to insert closing brackets itself, it leaves the cursor before `]]` so the user can keep typing a heading fragment. Typing `#` inside a wiki field explicitly starts heading autocomplete, including after an accepted canonical `doc:id|title` completion. Heading completion filters and replaces only the text after `#`, so UUID-backed canonical links still show heading suggestions. Live mode hides inactive wiki-link markers and styles the visible label; placing the cursor inside the link reveals source.
- External image wiki embeds use `![[https://...]]`; Preview/view/public translate them to standard Markdown image rendering before the sanitized Markdown pipeline, and live mode renders inactive embeds as stable image preview frames.
- Standalone document transclusions use `![[doc:id|label]]` or unambiguous `![[Title]]` syntax. Preview/view/public split those lines into recursive `MarkdownDocument` embeds styled with `.vault-md-document-embed`; inactive Live mode now renders standalone transclusions through `components/markdown/live-blocks.ts` as direct `StateField` block widgets that reuse `MarkdownDocument` and reveal the raw source when the cursor enters the line. Heading fragments on document embeds render only the selected heading's owned section, from that heading until the next heading of equal or higher level. Embeds are permission-aware, public pages only include public document Markdown, and recursive embeds are capped.
- Uploaded image asset embeds use `![[asset:id|label]]` with optional controlled attributes such as `{layout=wrap align=right width=320 caption="Figure" alt="Description"}`. Read mode and inactive Live mode use the same parser. Supported image layout values are `block`, `wrap`, and `inline`; alignment is `left`, `center`, or `right`; width is `small`, `medium`, `large`, `full`, sanitized pixels, or sanitized percentages. Raw CSS is intentionally not accepted in asset embed syntax. PDF/file embeds render as compact cards that open `/api/assets/:id/content?doc=:docId` in a new tab when the asset is readable.
- Editor asset autocomplete activates inside `![[asset:...]]` and only suggests the current user's assets plus assets already linked to the open document. It does not query global public gallery assets. Choosing an existing asset calls `/api/assets/:assetId/link` before inserting the Markdown reference, which creates or preserves the `document_assets` row needed for collaborator read-through.
- The owner publish control preflights the current Markdown for linked private embedded assets. Publishing still only mutates document visibility/public slug; private assets remain private and anonymous public readers receive unresolved/private placeholders for those embeds.
- Asset groups use `:::assets {layout=grid align=center width=full gap=medium columns=2 caption="Comparison"}` fences containing one asset embed per line. Read mode renders them as responsive grids; inactive Live mode renders the group through `components/markdown/live-blocks.ts` as a direct `StateField` block widget, and cursor/selection entry reveals the literal Markdown source. The toolbar Asset group button inserts a scaffold or wraps selected standalone asset embed lines. Rendered Live groups expose an icon-only top-right configure button that opens a panel for columns, gap, alignment, width, and shared caption; edits rewrite only the opening fence line. Fixed `columns=2|3|4` collapse to one column on mobile. Group attributes are deliberately limited to grid layout, alignment, width, gap, columns, and shared caption.
- The `:::assets` string transform consumes only horizontal whitespace after its closing fence. Following blank lines must remain: consuming them glues subsequent Markdown to the group's HTML and hides a checklist that follows it.
- Inactive Live-mode callouts are now also owned by `components/markdown/live-blocks.ts`. They render through `MarkdownDocument`, the same renderer used by Read mode, so callout icons, colors, title/body parsing, and nested Markdown stay matched instead of relying on per-line CodeMirror styling. Moving the cursor or a selection into the callout reveals the raw blockquote source.
- Inactive Live-mode GFM tables are owned by `components/markdown/live-blocks.ts` as direct block widgets. They render through `MarkdownDocument`, matching Read-mode table styling, while cursor or selection entry reveals the raw table source. Table detection requires a header row followed by a valid delimiter row and ignores matching text inside fenced code or other higher-priority live blocks.
- Core math rendering uses `remark-math` and `rehype-katex` in `MarkdownDocument`. Read mode, public pages, official docs, share views, and document embeds support `$inline$` and `$$block$$` math without loading remote math scripts. Inactive Live-mode display math is a core LiveBlockSpec that renders through `MarkdownDocument`; when active, the raw TeX source remains editable and a measured KaTeX preview frame is inserted directly underneath the source. Inactive Live-mode inline math renders through a KaTeX inline widget, ignores escaped dollars and inline-code spans, and reveals the `$...$` source when the cursor enters the range. Active inline math shows a floating KaTeX tooltip preview without changing document layout.
- Source mode shows a compact floating asset inspector when the cursor is inside an asset embed source; Live mode uses the object toolbar instead. Layout, alignment, width, caption, and alt controls rewrite the embed's Markdown attribute block in place without changing document layout; no separate asset-layout table or hidden metadata exists.
- Markdown image rendering uses a stable responsive frame so slow or broken image loads do not repeatedly change document layout height. Standalone image lines (`![[asset:…]]{…}`, `![[https://…]]`, `![alt](url)`) are Live blocks (`kind: "image"`, priority 25, before document embeds because `![[asset:id|label]]` also parses as a wiki embed) drawn from the whole-document state field, not the viewport-only view plugin. Previously an image that scrolled out of view lost its widget, CodeMirror re-estimated the line as text and the page shifted up, then the lazy image re-grew from 0 px on the way back. `ImageBlockWidget` reserves its box from the asset's stored pixel size (`width`/`height` now in `AssetEmbedResolution`, from `server/assets.ts`) or the natural size this tab last saw (`live-objects.ts` caches), loads eagerly, and reports `estimatedHeight`. A revealed image keeps the picture rendered under its source line. Read mode emits the same `width`/`height` on asset `<img>` and passes them through `MarkdownDocument`'s `img` renderer.
- Document titles are intentionally not unique; document identity remains `documents.id`, and public route identity remains `public_slug`.
- Raw HTML in read-only/public rendering is parsed through `rehype-raw` and sanitized with an explicit `rehype-sanitize` allowlist. Scripts, event handlers, forms, unsafe URL protocols, and unsafe CSS values are not allowed; a constrained inline `style` allowlist supports common presentation styles. HTML inside fenced code blocks still displays as code.
- Iframes are allowed only for explicit HTTPS embed sources in `MarkdownDocument`: YouTube/YouTube nocookie, Spotify, TIDAL, Vimeo, SoundCloud, Apple Music, and Bandcamp. The renderer normalizes iframe `sandbox`, `allow`, `allowFullScreen`, `loading`, and `referrerPolicy` attributes instead of trusting arbitrary author-provided iframe permissions. Self-closing iframe syntax is normalized to a closing-tag iframe before Markdown HTML parsing.
- `MarkdownDocument` renders Obsidian-style blockquote callouts from `> [!type] Title` or tight `>[!type] Title` syntax. Supported default types/aliases follow Obsidian's documented set: note, abstract/summary/tldr, info, todo, tip/hint/important, success/check/done, question/help/faq, warning/caution/attention, failure/fail/missing, danger/error, bug, example, quote/cite. Fold markers `+` and `-` render as open/collapsed details.
- Rendered callouts expose `.callout`, `.callout-title`, `.callout-icon`, `.callout-content`, `data-callout`, `data-callout-resolved`, and CSS variables `--callout-color` (RGB triple) and `--callout-icon`. Snippets can override both: `--callout-color` via `rgb()/rgba()`, and `--callout-icon: lucide-<id>` is resolved client-side by `components/markdown/CalloutIcon.tsx` (built-in icon SSR'd as fallback, custom Lucide icon lazy-loaded via `lucide-react/dynamic`).
- Rendered callouts preserve normal Markdown inline rendering in the body, including links, bold, italic, and code, even when the body starts in the same blockquote paragraph as the `[!type] Title` marker.
- Rendered callouts preserve source line breaks inside the callout body as separate body paragraphs instead of collapsing them into one paragraph. Live callouts intentionally stay source-preserving instead of replacing multi-line source with a rendered widget. Inactive callout lines are styled as one continuous block, the callout marker becomes an icon on the title line, body lines use a hanging indent so wrapped text stays aligned with the rendered callout body, trailing quote-only continuation lines are excluded from the rendered callout block, and the full source is revealed when the cursor enters the callout block.
- Live mode preserves the currently active structural block while mouse-drag selection starts from it, so dragging text inside an active callout does not immediately flip that callout back into its rendered inactive state.
- User CSS snippets apply in Read and **Live** mode, never Source (2026-12-02; before, the whole editor sat inside the scoped canvas in Live *and* Source, so a snippet also matched the gutters, tooltips, autocomplete and block handle). Live puts the scope attribute on `.cm-content` itself via `EditorView.contentAttributes` in the editor's extension set (Live only, so a mode switch reconfigures and never remounts); the `DocumentCanvas` around CodeMirror (`scopeElement="cm-content"`) only injects the sheet, substituted as `.cm-content.cm-content.cm-content[data-vault-snippet-scope="…"]` to lift snippet rules over the editor's own decoration styles. `.cm-content[data-vault-snippet-scope]` gets the read canvas's `contain: layout paint style; isolation: isolate` (caret mapping and tooltips checked under it). The served sheet (`serveSnippetCss`, `lib/snippets/live-aliases.ts`) widens `.vault-md-h1`…`-h6`, `-strong`, `-em`, `-code`, `-link`, `-wiki-link`, `-blockquote`, `-li` and `-hr` to their `vault-cm-preview-*` Live classes; rendered blocks carry the contract classes natively. The doc page gives editors the CSS only when they own the document or have not turned off `appearance/snippets`. A change to a document's styling (attach, detach, reorder, a CSS edit or delete of an attached snippet) publishes the `styles` live topic with the document ids, and every reader's open document page re-renders with the new sheet (2026-12-06, docs/29 §5); public and share-link pages pick it up on reload. Covered by `e2e/snippets.spec.ts`.
- Live callout lines also expose `.callout`, `data-callout`, `data-callout-resolved`, and `data-callout-fold` when present, so callout CSS variables from snippets can affect Preview and Live mode. Live mode uses a stronger CodeMirror translation layer plus classes such as `.vault-cm-callout-first`, `.vault-cm-callout-body-line`, and `.vault-cm-callout-marker` so generic `.callout` snippet/card styling does not turn each editor line into a separate card.
- Live preview allows the same iframe block tags and applies the same source allowlist plus normalized iframe permissions before rendering the inactive block preview.
- Live preview renders inline HTML and single-line sanitized raw HTML blocks. Multi-line raw HTML intentionally remains source in live mode; asset groups use the newer direct-decoration Live block layer. Full Read mode still renders all supported Markdown through the sanitized Markdown pipeline. Code fences remain source/code preview, not rendered HTML.
- The next Live Preview architecture is documented in `docs/05_EDITOR_AND_COLLAB.md`: syntax-aware `LiveBlock` scanning first, then direct-decoration `StateField<DecorationSet>` block widgets for vertical-layout-changing inactive previews. `components/markdown/live-blocks.ts` currently renders inactive asset groups, callouts, standalone document embeds, GFM tables, and display math while ignoring matching source text inside fenced code blocks. The specs are core's own list; extensions contribute through the one generic `extensionBlock` spec, never a spec of their own.
- Do not collapse or externally offset CodeMirror carrier-line geometry for rendered Live block widgets. Rules such as `line-height: 0` on `.cm-line` or `margin-block` on block widget containers break `posAtCoords()` and vertical cursor movement, causing clicks to land on the wrong line and arrow keys to skip or jump. Live block widgets should keep normal measurable line boxes, use internal padding for visual spacing, and `components/markdown/live-blocks.ts` handles adjacent-block ArrowUp/ArrowDown entry into source mode when CodeMirror's default visual movement would skip across a replaced block.
- GFM task-list checkboxes render without bullet markers and use custom theme-token checkbox styling instead of default browser controls. Live mode uses read-mode-style sans typography by default and replaces inactive list/task markers with rendered bullets, ordered numbers, or the same styled checkbox widget while preserving source syntax when the cursor enters the marker.
- Read/preview task-list items are a two-column grid (`1rem` checkbox + content). Non-checkbox children of `.vault-md-li:has(.vault-md-checkbox)` are pinned to the content column so nested `<ul>`/`<ol>` and loose-list `<p>` do not auto-flow into the narrow checkbox track (which previously rendered nested bullets one character per line).
- Live mode renders idle thematic breaks (`---`, `***`, `___`) as a horizontal rule (`HorizontalRuleWidget`) and styles single-line Setext headings (`Title` followed by `===`/`---`) as H1/H2 with the underline hidden; both reveal raw source when the cursor enters either line. `getFrontmatterEndLine()` is shared with the frontmatter-hiding extension so YAML `---` delimiters are never treated as rules, and a dash run directly under a paragraph stays a Setext underline (matching the remark renderer) rather than becoming a rule. Multi-line Setext paragraphs are intentionally left as source.
- Live mode decorates underscore emphasis (`_italic_`, `__bold__`) with CommonMark intra-word guards (`(?<![\w_])…(?![\w_])`, so `snake_case` stays literal) plus a link/URL/wiki-link guard so underscores inside destinations stay literal, and `~~strikethrough~~`. These previously rendered only in Read mode (remark-gfm); Live mode now matches.
- Fenced code blocks are language-aware in every mode. Read/public/embed rendering runs `rehypeCodeHighlight` (`lib/markdown/code-highlight.ts`) after both sanitizer passes; Live mode mounts the real `@codemirror/lang-*` grammar for the fence's language through `markdownLanguage({ codeLanguages: fencedCodeLanguage })` and colors it with `classHighlighter`. Both sides resolve the info string through the one catalog in `lib/code/languages.ts`, so a fence highlights identically wherever it is displayed.
- Live mode hides an idle fence's own ` ``` ` delimiters and reveals them the moment the cursor enters the block, matching how every other Live construct treats its markers. `codeFenceLineNumbers` returns `{ all, marks }` so the delimiter set comes from `CodeMark` nodes rather than a line-text scan.
- A fence's language is changed from the Live-mode toolbar's `<select>`, which rewrites **only the language word** and leaves the rest of the info string intact (``` ```js title=example ``` becomes ``` ```python title=example ```). Choosing "Plain text" clears the hint and its separating space. An unrecognized hint stays in the list as its own option, so opening the menu on a fence this build has no grammar for cannot silently rewrite the author's word. Like Format, the edit is one `isolateHistory` transaction bracketed by `stopCapturing()`, so it is a single undo step.
- **Run** (slice 4) appears in the code toolbar only for a language the signed-in user can actually execute — `/api/code/capabilities` is fetched once per editor, and an account outside the allowlist never sees a button that cannot work. Runs live in `codeRunsField` (`components/markdown/code-run.ts`), anchored to the fence's start and mapped through every change, local or over Yjs; output renders as a block widget under the fence in plain DOM via `textContent`. The toolbar tooltip only rebuilds when a run *starts or ends* or an input box opens or closes (`codeToolsStateChanged`, renamed from `activeRunsChanged` in slice 5), never on the 400ms poll or an input keystroke, which would remount it under the cursor and swallow clicks. A result goes stale, with a visible note, the moment the block's text differs from what was submitted. Deleting a fence cancels its in-flight job, since the output would have nowhere to render.
- The Live-mode code toolbar (`components/markdown/CodeFenceTools.tsx`) is a selection-driven CodeMirror tooltip, not a widget replacing the block: code inside a fence stays editable, selectable, and collaborative. It is one compact row — language select, divider, Run and Input (only for users who may run code), then icon-only Copy and Format — and shows a message line only after an action fails; a language with no formatter for this user gets no Format button rather than a disabled one. `Alt-F10` focuses its first enabled control. It declares `tooltipSpace` below the sticky formatting row, which it previously opened underneath.
- **Copy on hover** (2026-09-25, reworked 2026-09-26): copy is a bare icon, no box. On a block, the language label and the icon share one spot and hovering swaps them with a short lift/fade; Live mode drives this with a `vault-cm-code-hovered` class on the fence's first line (a block is several line elements, so there is no one element to `:hover`), which keeps `FenceHeaderWidget`'s DOM alive so the swap animates both ways. On inline code the icon sits **inside** the chip at its right end over a gradient in the chip's solid colour, so the code fades out under it: Live mode places `InlineCopyWidget` just before the closing backtick so it lands inside the chip's mark element; Read mode puts the button inside the `<code>` itself (no wrapper). Hover is tracked in `codeHoverField`, updated from `mousemove` only when the target changes and never during a drag. Buttons read the text at click time and never move the cursor. Read mode does the same in `CodeBlock`/`InlineCode` (`components/markdown/CodeBlock.tsx`): the block's copy fades in on hover (always shown on touch screens), and inline code gets a hover button unless it sits inside a link, button, summary or label. `MarkdownDocument`'s `pre` renderer marks its own `<code>` child with `inBlock` via `cloneElement` — context is unavailable because the tree also renders as a server component and through `renderToStaticMarkup` — and statically rendered inline code is still a bare `<code>`. Both copy the body without its trailing newline.
- **Coloured diagnostics** (2026-09-25): compiler output is split by `highlightDiagnostics` (`lib/code/diagnostics.ts`) into location, severity, flags, gutter, source excerpt and caret, and rendered as class-tagged spans via `textContent` — the colouring a terminal would show for GCC/GHC, applied uniformly to javac too. It parses text instead of re-admitting the compilers' own ANSI colour codes, which `inertOutput` strips on purpose.
- **Language completion and starter code** (2026-09-25): on a fence's opening line, typing a language (```` ```has ````) opens the editor's normal completion menu (`codeLanguageCompletionSource`, `components/markdown/code-language-completions.ts`). Picking a language on a new or empty block closes the fence if needed and inserts a runnable starter program from `lib/code/templates.ts` with `Hello, world!` selected; on a block that already has code it only renames the language. A bare ```` ``` ```` never opens the menu by itself (Enter would otherwise accept the first language), an exact id or alias ranks first (```` ```js ```` → JavaScript, not JSON), and `/code` plus the toolbar button now insert an untitled fence with the cursor on the language word and open the menu explicitly. Templates use each formatter's own style, so Format right after inserting is a no-op.
- **Idle-block chrome** (2026-09-25): while the cursor is outside a fence, its (hidden) opening line carries the language label top-right and its closing line carries a round ▶ button bottom-right, which becomes ■ while that block runs. Both come from `chromeDecorations` in `code-run.ts` and are absolutely positioned inside those lines, so they add no height. The ▶ is drawn only for a closed, non-empty block in a language the user can run. Blocks are drawn as one slightly lifted box in both modes — 6px radius, hairline edge, soft bottom shadow — Live mode assembling it from `vault-cm-code-first`/`-last` line classes. The output panel header reads e.g. "Finished · CPython 3.12 · ran in 254 ms", with a compile time for compiled languages and the exit code only when non-zero. Compiler output from a build that **succeeded** is collapsed into an amber `<details>` line ("2 warnings", counted by `countCompilerWarnings`; "Compiler output" when there are none); a failed build's diagnostics stay expanded and red. In Live mode the block surface is deliberately translucent: CodeMirror paints its selection behind the lines, and an opaque background hid a drag-selection.
- **Format routes by language** (slice 5). Prettier languages format in the browser worker; Python, Java, Haskell, C and C++ format on the runner as an `operation: "format"` job (`formatCodeOnRunner` in `code-run.ts`), offered only when capabilities report `canFormatOnRunner` — so, like Run, only for allowlisted users. The result goes through the same `formattedCodeChange` revalidation as the browser path. `formatJobOutcome` (`lib/code/jobs.ts`) refuses a truncated or empty result, and the toolbar refuses to send source that `survivesInertOutput` says the server's output filter would alter (a form feed or literal escape would otherwise vanish from the author's code).
- **Stdin** (slice 5): the toolbar's **Input** toggle opens a textarea under the fence. It lives in `codeInputsField`, anchored and mapped like runs, and is private to the session — never in Markdown, Yjs or a collaborator's view. `InputWidget.eq` compares ids only, on purpose: comparing text would rebuild the DOM on every keystroke and drop focus. Ctrl/Cmd+Enter in it runs the block; Escape returns to the editor. A run records the stdin it was sent, and the output panel marks itself stale when the code *or* the input changes. The document id reaches the widgets through the `codeDocumentId` facet rather than props.
- `MarkdownDocument` emits stable `.vault-md-*` classes for future document themes and user CSS snippets.
- Mobile document editing uses an edge-to-edge editor surface, separate padding for title/status controls, horizontally scrollable mode/format controls, and `.vault-markdown-editor` CodeMirror overrides. The mobile fold gutter is hidden and the line-number gutter is constrained so the writing area stays wide on phone screens.
- Document edit pages now use the workspace shell plus an editor-first canvas. The visible document surface is the Markdown toolbar, title, and live editor; the old route header and persistent bottom Save button are hidden. Manual save UI only appears when autosave/collaboration is in an error or disconnected state. Share, publish/unpublish, copy public link, restore points, and archive live in the workspace right context panel instead of inside the document canvas.
- `VaultWorkspaceShell` owns panel behavior. The left navigation panel and right context panel have draggable resize handles on desktop and persist widths/collapsed state in `localStorage`. The right panel is a contextual workspace service: routes provide its contents, but the shell owns the panel chrome, collapse button, width, and persistence.
- `WorkspaceTabBar` owns client-side tab ordering. Tabs are draggable with pointer/mouse drag-and-drop, and each reorder writes the new order back to `vault.workspace.tabs.v1` in `localStorage`. Document removal events close every open tab for that document; if the removed tab was active, navigation prefers the tab to its left, then the tab to its right, then `/workspace`. A tab closes from its X, a middle-click, the `global.closeTab` shortcut (default `Alt-w`; Ctrl/Cmd+W is reserved by browsers and cannot be intercepted) or the palette's `/close` command, which reaches the strip through the `vault:workspace-close-active-tab` event; closing the active tab moves to its left neighbor.
- Workspace panel and tab state render server-safe defaults for hydration, then restore persisted `localStorage` state in a queued client callback. This avoids server/client markup mismatches while keeping the shared protected workspace layout mounted across grouped route transitions.
- The workspace route-group layout injects an inline history-restore guard before React hydration. It forces a normal reload when the browser restores a workspace page through back/forward cache or a `back_forward` document navigation after leaving the app. This must run outside React because broken restores can occur before client effects attach. Debug logs can be enabled with `localStorage.setItem("vault.debug.historyRestore", "true")`. Without this guard, returning from browser PDF viewers, address-bar searches, or external sites can restore stale React/RSC workspace state with missing content or default panel/tab state. In-workspace App Router history navigation is unaffected.
- User has confirmed Markdown editing works in production.
- Uploaded document assets have a working slice: schema/quota metadata, private R2 upload, permission-checked content serving, toolbar upload insertion, private/document-scoped editor autocomplete, Live/Read `![[asset:id|label]]` Markdown rendering, and asset library configuration are implemented. Assets remain user-owned and private by default. Public document pages only resolve explicitly public assets, so publishing a document does not publish embedded private assets.
- Public gallery lists explicitly published assets alongside public documents. Public asset cards open a floating details panel on click, with metadata plus copy embed/copy ID/open actions; no asset is selected by default, and public assets are intentionally copied from this panel rather than appearing in private editor autocomplete.
```

---

## 10. Collaboration Implementation

Current collaboration status:

```txt
Markdown collaboration is deployed and user-confirmed working. Owner/editor sessions and signed-in members using active members-editor share links receive signed Hocuspocus room tokens, CodeMirror binds to `Y.Text`, and the collab service persists text to `documents.markdown` plus binary Yjs state to `document_collab_states`.
```

Important files:

| Path | Purpose |
|---|---|
| `scripts/collab-server.mjs` | Hocuspocus websocket service |
| `lib/collab-token.ts` | Signed room token helper |
| `components/markdown/MarkdownEditor.tsx` | Creates Hocuspocus provider and CodeMirror/Yjs binding |
| `Dockerfile.collab` | Production collab service image |
| `docker-compose.production.yml` | Adds `collab` service on `127.0.0.1:18211` |

Current behavior:

```txt
- Owner/editor document sessions receive a collaboration token. Signed-in users with an active members-editor share link also receive a token while using `/docs/[docId]?share=...`.
- Token includes document id, user id, role, display identity, optional avatar URL, optional share link id, expiry, and HMAC signature.
- Collab service validates the token and re-checks current database edit permission before room access. If a token was granted by a share link, the service also re-checks that the link is enabled, unexpired, scoped to members, and configured for editor access on the same document.
- Link-editor collaboration does not create a `document_permissions` row and does not grant share, delete, or publish rights.
- Yjs awareness powers remote cursors/selections and lightweight toolbar-adjacent presence. The editor hides the presence cluster while solo editing; when more than one awareness user is in the room, it shows overlapping avatar circles using each user's cursor color. Hovering near the cluster expands the icons side-by-side, and hovering an icon shows the user's name/email details.
- Hocuspocus loads `document_collab_states.yjs_state` first. If no row exists, it seeds a Y.Doc from `documents.markdown` once and immediately stores that seeded Yjs state.
- Hocuspocus stores collaborative document text back to `documents.markdown` and the compact Yjs CRDT snapshot back to `document_collab_states`.
- Hocuspocus also reconciles `document_assets` during store by deleting stale links for assets no longer embedded in the persisted Markdown.
- Live-update notices (since 2026-12-05; tasks since 2026-10-15): the collab service publishes on the general `vault_events` channel (`docs/29_LIVE_UPDATES_PLAN.md`). It keeps an in-memory task signature per loaded document (task-marker lines, the indented note/child lines under them, and headings; seeded in `afterLoadDocument`, dropped in `afterUnloadDocument`) and, only when it changed, sends `{"t":"tasks","i":[document_id]}` inside the store transaction; it also sends `{"t":"docs","i":[document_id]}` at most once a minute per document so open file trees see the new `updated_at`. The web process `LISTEN`s once (`server/live-events.ts`), resolves each notice's audience (`server/live-audience.ts`) and streams it to those users' tabs via `GET /api/events` (SSE). See `docs/24_TASKS_AND_AGENDA_PLAN.md` §5.4.
- Persisting Yjs state is required for reconnect safety. Reloading every room from plain Markdown creates new CRDT item identities for the same visible characters; a browser reconnecting with older Yjs state can merge both copies and duplicate the full document.
- Non-collab full Markdown writes and restores delete the `document_collab_states` row so the next collab session reseeds from the newest Markdown.
- Before collaborative persistence overwrites Markdown, the collab service uses the same batched checkpoint policy and writes `document_versions.reason = 'collab'` when a checkpoint is due.
- The Markdown editor starts in normal local-autosave mode and only attaches the CodeMirror/Yjs binding after the Hocuspocus provider reports sync. This prevents a blank editor, lost body saves when `ws://localhost:1234` is unavailable, and duplicate full-document inserts from binding local text into an unsynced empty `Y.Text`.
- In collaborative mode, CodeMirror state should be updated through the `y-codemirror.next` binding and the editor `onChange` callback. Do not add a separate `Y.Text.observe()` path that calls `setMarkdownValue()`: `@uiw/react-codemirror` treats `value` prop changes as external document replacements, and those replacements can be echoed back into `Y.Text` as local edits.
- In collaborative mode, CodeMirror receives a one-time initial Markdown value after the first provider sync for that session, then Yjs owns further document updates. Do not bind the `value` prop directly to `Y.Text.toString()` across renders or refresh the initial value on every reconnect/sync event; that can re-present full-document text to CodeMirror while `yCollab` is also applying Yjs updates.
- When switching from Read back to Source/Live in collaborative mode, CodeMirror is remounted with the current `Y.Text` snapshot as its mount seed. This prevents the editor from showing the first synced body while Read still shows the latest React/Yjs markdown state.
- Do not add server-side "deduplication" logic that rewrites repeated document bodies. Repeated content can be intentional user content, so duplication prevention must happen at the collaboration/source-of-truth boundary rather than by guessing after the fact.
- After collaboration is synced, the normal server action saves title changes only so it does not overwrite the live Yjs body.
- Room tokens last four hours, but the editor never sits on an expired one (since 2026-11-30): the provider's `token` is a function that asks `POST /api/documents/[id]/collab-token` (`server/collab-tokens.ts`; session cookie, or the embed session bearer for `/embed/editor`, which must name the document; edit access, share-link access and bans derived again; any failure is a 404) whenever the current token has under five minutes left (`lib/collab-token-expiry.ts`, read without verifying). A refused authentication retries three times with a forced refresh and backoff before falling back to "disconnected" and manual Save; returning to the tab or coming back online reconnects at once instead of after the socket's backoff. Before this, a tab left open past four hours (or a laptop that slept) reconnected with its expired token and stayed disconnected until reloaded.
- Text typed into the local editor before the room's first sync is carried into the room (`carryLocalEdits` in `MarkdownEditor.tsx`, one minimal edit, only when the room still holds exactly what the local editor started from) instead of being dropped when the collaborative editor replaces it; the replacement editor gets the caret back and, if it was being typed in, the focus.
- Viewer/public routes remain read-only and do not connect to the collaboration service.
```

Known collaboration caveats:

```txt
- If Firefox reports `ws://localhost:1234` connection refused, the local collab server is not running or failed to start. Run `npm run collab` in a separate terminal.
- Title editing is still saved through the normal document autosave path, not collaborative Yjs state.
- Append-only Yjs update-history tables are not implemented; current collaboration persistence stores the latest compact Yjs state snapshot plus Markdown text.
```

---

## 11. Friend System

Current friend system status:

```txt
Implemented with profile search suggestions, accept/reject, friend list, remove friend, and friend-aware document sharing.
```

Important files:

| Path | Purpose |
|---|---|
| `db/schema.ts` | `friend_requests` and `friendships` tables |
| `server/friends.ts` | Friend request and friendship actions/queries |
| `app/dashboard/friends/page.tsx` | Friend management UI |

Current friend actions:

```txt
sendFriendRequestAction()
acceptFriendRequestAction()
rejectFriendRequestAction()
removeFriendAction()
listFriendPageData()
listFriendsForUser()
```

Known friend system caveats:

```txt
- Friend and document sharing search matches nickname, username, and email through `/api/users/search`.
- User-search inputs suppress browser autofill/autocomplete (`new-password`, no autocorrect/capitalize/spellcheck) so Firefox/Chrome contact suggestions do not cover Vault's custom suggestion popover.
- Manual friend request and document sharing submit fall back to exact username/email when no suggestion is selected.
- Friend-based document sharing verifies friendship server-side before granting access.
```

---

## 12. Public Notes

Current public notes status:

```txt
Implemented for owner-published documents.
```

Public route:

```txt
/public/[slug]
```

Current behavior:

```txt
- Owner can publish/unpublish a document from the document page.
- Publishing generates a stable `public_slug` if one does not already exist.
- Unpublishing keeps the slug reserved and sets visibility back to private.
- `/public/[slug]` selects title/content/updated_at plus owner nickname/username/avatar for public, non-deleted documents.
- The dashboard Public Notes tab lists all published documents globally, not only the current user's own published documents.
- Public Notes cards link to `/public/[slug]` and show owner nickname/username only, not owner email.
- Published note pages credit the owner under the title with nickname/name, username when available, avatar/fallback, and update date.
- Published note pages emit per-document OpenGraph/Twitter metadata with title, Markdown-derived snippet, owner author metadata, canonical URL, and a generated rendered-document preview image at `/public/[slug]/og`.
- Published note pages use very tight mobile gutters and a `vault-public-markdown` class with narrower mobile list/callout/blockquote spacing so public docs do not feel squeezed on phones.
- Public documents show a badge in dashboard/editor views.
- Published documents expose a copy-link button in the editor.
```

Known public note caveats:

```txt
-
```

---

## 13. Admin and Official Docs

Current admin/docs status:

```txt
Implemented as a first vertical slice with DB-backed admin checks, user moderation, and manual official docs publishing.
```

Admin routes:

```txt
/dashboard/admin
/dashboard/admin/docs
/dashboard/admin/docs/[docId]
```

Public official docs routes:

```txt
/docs
/docs/guides/[slug]
```

Important files:

| Path | Purpose |
|---|---|
| `server/authz.ts` | `requireActiveUser()`, `requireAdmin()`, active ban detection |
| `server/admin.ts` | Admin user list/search, role changes, ban/unban actions |
| `server/official-docs.ts` | Official docs list/read/create/save actions |
| `app/dashboard/admin/page.tsx` | User moderation UI |
| `app/dashboard/admin/docs/page.tsx` | Official docs admin list/create UI |
| `app/dashboard/admin/docs/[docId]/page.tsx` | Official docs manual editor route |
| `components/markdown/OfficialDocEditor.tsx` | Manual-save Markdown editor for official docs |
| `app/banned/page.tsx` | Active-ban explanation page |
| `app/docs/page.tsx` | Hybrid official docs index: workspace shell when signed in, public docs layout when anonymous |
| `app/docs/guides/[slug]/page.tsx` | Hybrid official guide renderer: workspace shell when signed in, public docs layout when anonymous |

Current moderation behavior:

```txt
- Admin role lives in `users.role`.
- Active bans are rows with `banned_at` and either no `banned_until` or a future `banned_until`.
- `requireActiveUser()` redirects active bans to `/banned`.
- `requireAdmin()` checks `users.role = 'admin'` from the database.
- Document, friend, profile, admin, and official-doc mutations use active-user/admin gates.
- Admins cannot ban themselves or demote themselves.
```

Current official docs behavior:

```txt
- Official docs are separate from collaborative user documents.
- Repo-backed docs live under `content/docs/**/*.md`, are canonical, and appear read-only in `/dashboard/admin/docs`.
- DB-backed docs live in `official_docs`, are editable from `/dashboard/admin/docs/[docId]`, and are useful for quick admin-authored pages.
- Admin editor uses CodeMirror with manual save, source/split/preview modes, and HTML tag autocomplete.
- Admin editor exposes category and sort order metadata.
- No Yjs collaboration token or room is created for official docs.
- Public official docs render repo docs plus DB docs with `status = 'published'`.
- `/docs` and `/docs/guides/[slug]` use a documentation-site layout with a left sidebar grouped by category.
- `/docs` and `/docs/guides/[slug]` are dynamic DB-backed routes so production builds do not require the target DB schema to exist at build time.
- Repo doc slugs win collisions. DB docs that collide with repo slugs are hidden publicly and blocked from saving until their slug changes.
```

Known admin/docs caveats:

```txt
- There is no seeded first admin yet; set `users.role = 'admin'` manually for the first trusted account after migration.
- There is no audit log table yet for moderation actions.
- Initial repo docs exist for Markdown basics, wiki links/embeds, callouts, CSS snippets, safe HTML/embeds, and sharing/permissions.
```

---

## 13.1 Workspace UI Knowledge

Current workspace routes:

```txt
/workspace
/docs/[docId]
/docs
/docs/guides/[slug] when signed in
/dashboard/settings
/dashboard/friends
/dashboard/admin
/dashboard/admin/docs
/dashboard/admin/docs/[docId]
/gallery
```

Current workspace behavior:

```txt
- `app/(workspace)/layout.tsx` wraps protected workspace routes in a shared persistent shell. Navigating between grouped workspace routes keeps the tab bar, icon rail, side panel chrome, and resize/collapse client state mounted instead of recreating a full shell per page.
- `VaultWorkspaceShell` owns the icon rail, draggable page tabs, left panel, right context panel, and resizable/collapsible side panel state.
- Icon rail icons only switch the left panel; none navigates (`selectRailMode`). Clicking the icon of the open panel closes it, so an icon toggles its panel; while collapsed, the remembered mode keeps a small marker. Navigation into each area lives inside its panel. The mobile Panel drawer uses the same items (`railItems`) and closes when a link inside it is followed.
- The shell gives pages no padding (`contentClassName` is `px-0 py-0`; documents manage their own measure). Every other workspace page wraps itself in `components/workspace/WorkspacePage.tsx` for consistent gutters with the side panels open (assets, gallery, friends, and `AdminShell`).
- The right panel's heading comes from `WorkspacePageRegistration`'s `rightPanelTitle` ("Document", "Asset"; default "Context"). Panel content is built from `components/workspace/ContextPanel.tsx` (`ContextPanelBody`, `ContextPanelSection` with icon tile, title, description, optional action, `tone="danger"`), used by the document panel, its tasks section, and the asset panel. `requestOpenRightPanel()` only opens the mobile sheet below `lg`.
- `WorkspaceChrome` supplies shell data from `getWorkspaceData()` and pages use `WorkspacePageRegistration` to set the active tab title, optional right context panel, and current document item. It keeps a client-side workspace document snapshot that can be patched without waiting for the shared layout to rerender.
- `components/workspace/workspace-events.ts` exposes `dispatchWorkspaceDocumentChanged()`/`Removed()`. The Markdown editor dispatches title/update events as the title changes and after saves; since 2026-12-05 the tree binding (`lib/live/bindings/tree.ts`) applies them as local patches to the TanStack tree cache, and server notices reconcile.
- **Live tree (2026-12-05, docs/29).** The Files panel, search panel, new-tab recents, tab icons/paths and background-tab titles read a normalized tree from the TanStack cache (`liveKeys.workspaceTree()`), seeded from the layout's server snapshot. `docs`/`folders` notices with ids fetch `GET /api/workspace/items` and upsert what returns, removing what doesn't; no ids, more than 50, or a `settings` notice naming `workspace/pinned` or `files-assets/defaults` (Bin retention) refetch `GET /api/workspace/tree`; other settings leave the tree alone (every `settings` notice names its setting since 2026-12-06). Documents and folders both carry a `version` (server `updated_at`; a shared folder's also moves with its share's role) that no older read overwrites. Tree writes no longer call `router.refresh()`; folder rename/move/delete, document move and folder default tags still `revalidatePath("/", "layout")` because the document page renders its breadcrumb and inherited tags on the server. A document both filed in the viewer's folder and shared directly with them is now one record (in the folder tree), no longer listed twice.
- Workspace tabs are client-side navigation state persisted in a cookie (§17); deep links still use normal route URLs.
- Tab and document switches respond on the next frame (2026-12-02, docs/25 §8): the tab strip marks the tab you click, cycle to (Ctrl+Tab), reopen, or land on after closing the active one as active at once (`pendingHref` in `WorkspaceTabBar`, cleared when the real active page arrives or after 8 s), Files-panel rows do the same through `NavPendingMarker`, and the document area enters with a 120 ms opacity fade (`.vault-doc-enter`, none under reduced motion) instead of the old 600 ms fade-and-slide. The row above the editor title (folder path, backlinks chip) is always one line tall so the title never jumps when backlinks load, and the outline's gutter measurement carries over between documents so its inline toggle does not push the page down a frame late.
- The workspace shell is viewport-bound (`h-dvh`/`overflow-hidden`). The browser body should not scroll on workspace pages; the center `main` content area scrolls independently, and side panels own their own internal scroll regions.
- `/workspace` is a raw new-tab surface: greeting title, underline document search, New document action, and one list that shows recent documents until a search query filters owned/shared documents.
- A document tab's hover tooltip shows its folder path (`Work/Specs/Title`). The path is derived live in `WorkspaceChrome` from the sidebar tree (`buildDocumentFolderPaths` over owned + shared folders) and passed down through `VaultWorkspaceShell` — never stored on the tab, because tabs persist in a cookie and a folder can be renamed or moved while a tab sits open. A folder the viewer cannot see contributes no path rather than a misleading one.
- The document page repeats that path as a static breadcrumb above the title (`components/markdown/DocumentFolderPath.tsx`), in both the editor and the read-only view, since the tab strip only has room for a name.
- A folder's three-dot menu opens `FolderSettingsDialog` (`components/folder-settings-dialog.tsx`), which holds both **Default tags** and **Sharing** as tabs. "Share folder…" and "Folder settings…" are the same dialog entered at different sections; the standalone `folder-share-dialog.tsx` is gone.
- Documents in the Files panel (both trees) have a three-dot menu like folders: Rename (inline, editors and owners; `saveDocumentTitleAction`), Move to (owner; radio submenu of the user's folders by path), Copy link, and Move to Bin (owner; same tab-close-first order as `DocumentArchiveForm`). Move to Bin asks through `ConfirmDialog` with a "Don't ask again" box unless the user's `filesAssets.confirmMoveToBin` preference is off; `components/workspace/move-to-bin-preference.ts` holds that preference client-side so the file tree, the document panel's Move to Bin button, and the Files & assets settings toggle agree without a reload. Row actions reach doc rows through `DocActionsContext` in `WorkspaceFileBrowser` rather than props threaded through every folder node. A Files-panel rename dispatches `dispatchWorkspaceDocumentChanged({ ..., renamed: true })`; `renamed` is what makes an open `MarkdownEditor` adopt the title (so a later save can't write the stale one back) and `WorkspaceTabBar` retitle background tabs — the editor's own keystroke events leave it unset.
- Right-click opens the row's existing three-dot menu at the cursor instead of the browser menu, via `components/ui/use-context-menu.tsx` (`useContextMenu`, `WithContextMenu` for `.map()` rows): Files-panel folders and documents, `/assets` and `/gallery` asset cards, and task rows on `/tasks` (not compact calendar rows) and in the Tasks panel. Shift+right-click and right-clicks in text fields keep the native menu; a keyboard context-menu key anchors to the row. The right-click opens the menu by `click()`ing its "⋯" trigger (wired with the hook's `triggerRef` callback ref), never through a controlled `open` prop: Base UI treats a menu whose open event wasn't a click as hover-opened and closes it the moment the pointer leaves the popup. Those menus are non-modal so right-clicking another row lands on it (a modal menu's backdrop would swallow it). `DropdownMenuContent` forwards Base UI's `anchor`.
- On `/assets`, a left-click on empty space in `main` (not an item, control, text selection, or the click that only dismissed a menu) clears the selection and `?asset=`. It no longer collapses the right panel: Details is a toggle (see below). `requestCloseRightPanel()` still exists for other callers.
- Workspace tabs have a mobile-safe minimum width and live inside a horizontal scroll container rather than shrinking to fit. On mobile, the workspace exposes a Panel drawer with the same mode choices as the desktop icon rail, and document routes expose a Context drawer for right-panel actions.
- Every left-panel mode is built from `components/workspace/SidePanel.tsx` (`SidePanelHeader` with icon/title/subtitle/actions, `SidePanelToolbar` + `SidePanelSearch`, `SidePanelBody`, collapsible `SidePanelSection`, `SidePanelNavItem` rows, `useActiveHref()` for URL- and query-aware active state). Modes: Files (`WorkspaceFileBrowser`), Search (results grouped into your documents / shared / public / guides), Tasks (`WorkspaceTasksPanel`, header refresh + open `/tasks`), Gallery (Browse links into `/gallery` views, filter, Enter opens the full search, public documents), Assets (`WorkspaceAssetsPanel`: library filters with counts as deep links into `/assets`, recent uploads with thumbnails, upload with progress from the panel), Docs (filter, collapsible categories), Admin (`WorkspaceAdminPanel`). The old `WorkspaceUtilityPanel` is gone.
- `/dashboard/settings` now opens the reusable `SettingsModal` with the account section selected. The modal shell and account section are in place, but the icon rail still navigates to the settings route; the follow-up is to open the same modal over the current workspace tab without replacing it.
- The workspace search panel filters owned docs, shared docs, public docs, and official guides client-side and groups the matches by source.
- The workspace gallery panel links Everything / Documents (`q=kind:document`) / Assets (`q=kind:asset`) / Trending (`q=sort:trending`), filters public docs inline, and opens `/gallery?q=...` on Enter.
- The full `/gallery` workspace page uses a grid of rendered document preview cards via `WorkspaceDocumentPreviewCard`, reusing the `.vault-doc-preview-*` visual language from the old dashboard previews.
- Signed-in public-document browsing stays inside the workspace: gallery/search public document links route to `/workspace/public/[slug]`, which renders a read-only workspace-native page and context panel. The canonical anonymous/share route remains `/public/[slug]`.
- `/docs/[docId]` is the most complete editor-first route: the document canvas only contains toolbar, live presence, title, editor/preview surface, and fallback save state. Share, visibility, history, and archive controls live in the right context panel.
- Settings, friends, admin users, admin docs list, admin official-doc editor, gallery, and signed-in official docs routes now render inside the workspace shell with flatter workspace-native surfaces.
- `app/dashboard/admin/docs/[docId]/page.tsx` moved to `app/(workspace)/dashboard/admin/docs/[docId]/page.tsx`; it now registers its right context panel and uses a flatter `OfficialDocEditor` surface.
- `/assets` (redesigned 2026-11-23, docs/26 §7) gives each area one job: the left panel is places (All files, Shared, Bin), the folder tree and one storage meter; the page header is the folder path as the title (`FolderBreadcrumbs`, root "All files") with counts; one toolbar row has search, Filter (type), Sort, View (format + "Show names") dropdowns, a Details (ⓘ/`I`) toggle and a "+ New" menu (`LibraryToolbar.tsx`); and actions live in one gallery-wide context menu (`LibraryMenus.tsx`, Base UI `ContextMenu`: right-click, long-press, menu key/Shift+F10 replayed at the focused item) whose items depend on the target via `resolveContextTarget` (`lib/media-library.ts`: a file, a folder, the multi-selection it belongs to, or empty space). Cards have no "⋯" any more. Details is the shell's right panel registered only while the toggle is on, with `onRightPanelClose` (`WorkspacePageRegistration` → `VaultWorkspaceShell`): a page-owned panel ignores the shared collapsed state, its hide button and mobile sheet close the toggle, and its sheet opens when the page turns it on below `lg`; the open state is remembered per browser (`localStorage`, desktop only). `AssetDetailsPanel.tsx` shows one file (preview, click-to-rename title, facts, tag chips, an "Alt text & description" fold; edits save as you go through a serialised PATCH queue), a folder, a selection summary, or the place itself, each with a "⋯" carrying the same menu items. A plain click only highlights; ticking a circle or Ctrl/Shift-click starts selecting (all circles + the selection bar); on touch a tap opens and a long-press on an item selects it into selection mode (`LibraryContextMenu` `onItemLongPress`; the menu's own long-press only serves empty space). "Select" (item menus) and "Select items" (place menu) enter selection mode on purpose; it stays on, even with nothing ticked, until closed, and the selection bar carries a "⋯" with every selection action. Folders sit first inside every view (square tiles leading the mosaic and the square grid, rows in list/details. The "Masonry" view is a phone-gallery mosaic (`components/assets/JustifiedGrid.tsx`, `justifyRows` in `lib/media-library.ts`): rows in list order where every tile keeps its shape (`tileAspect`, clamped 0.4–3), tiles in a row share one height and each row fills the width; target height ≈ half the width (140–220 px), at most 3 tiles a row on a phone (`justifiedMaxPerRow`), 2/4 px gaps, 3 px corners, names on the picture. The public share gallery uses the same grid) and are selected by click, opened by double-click/Enter. Photo views hide names until hover unless "Show names" is on (saved with the view in `files-assets/media-library`); shared/public items carry link/globe badges. Uploads show in a corner tray (`UploadTray.tsx`); `?` opens `LibraryShortcutsDialog`. `AssetThumbnail`/`AssetPreview` live in `AssetPreviews.tsx`. `/gallery` cards still use `AssetActionsMenu`; downloads use `?download=1` on the content route.
- `/assets` keeps its type filter, visibility filter, and selected asset in the URL (`?kind=`, `?visibility=`, `?asset=`), updated shallowly with `history.replaceState(null, ...)`. The `null` matters: passing `history.state` carries Next's internal markers, and Next then skips syncing `useSearchParams`. The library, the Bin and the assets side panel load through TanStack Query (`components/assets/asset-queries.ts`); `dispatchAssetsChanged` (`lib/asset-events.ts`) and server `assets` notices both invalidate `["assets"]` (active views refetch, a collapsed panel's disabled query only goes stale), so uploads and edits from another tab, device or agent show without reload. The library sizes its header and grid with container queries (`@container`), because its width depends on which side panels are open; a fixed-width stats grid had overflowed the page. `GET /api/assets` also returns the caller's storage summary.
- `/gallery` lists public documents and public assets, filters through the shared metadata-aware search parser, supports tag/owner/kind/visibility filters, and supports `sort:score` plus `sort:trending` for public engagement ordering.
```

Known workspace caveats:

```txt
- Anonymous-capable `/docs` and `/docs/guides/[slug]` remain outside the protected route group so logged-out documentation keeps the public docs layout. Signed-in docs pages still manually wrap in the workspace shell and can be folded into a hybrid shared layout later if that becomes worth the added routing complexity.
```

---

## 14. Deployment Knowledge

Current deployment status:

```txt
GitHub Actions deploy workflow works on the mini-PC runner and runs the repo `scripts/deploy.sh` after resetting `/opt/apps/vault/repo` to `origin/master`.
```

Production domain:

```txt
https://vault.ems-place.com
```

Database connections (2026-12-02): the web app's main pool opens up to `DATABASE_POOL_MAX` connections (default 4, unset in production, so 4), beside the collab server (5) and the document write-lock pool (4): about 13 of Postgres' default 100. Set `DATABASE_POOL_MAX=1` in `.env.production` to return to the old single-connection behavior.

Current services:

| Service | Location | Port | Status |
|---|---|---:|---|
| `vault-web` | local dev / mini-PC Docker | 3000 in container, `127.0.0.1:18210` host bind | Runs with `npm run dev`; production image builds |
| `vault-postgres` | local Docker / mini-PC Docker | 5432 internal | Created for local dev and production compose |
| `vault-migrate` | mini-PC Docker | n/a | Production compose profile for `npm run db:migrate` |
| `vault-collab` | mini-PC Docker | 1234 in container, `127.0.0.1:18211` host bind | Hocuspocus/Yjs websocket service |
| `vault-runner` | mini-PC Docker, compose profile `runner` | none (reaches `web:3000` on `vault_internal`) | Code-execution supervisor (`runner/worker.Dockerfile`). Started by `deploy.sh` only when `CODE_EXECUTION_ENABLED=true`; holds the host Docker socket and the runner token, nothing else |
| `vault-redis` | mini-PC Docker | 6379 | Post-MVP |

FRP mapping:

```txt
Not configured yet
```

Caddy route:

```caddy
# Not configured yet
```

Cloudflare DNS:

```txt
Not configured yet
```

Migration command:

```bash
docker compose -f docker-compose.production.yml --profile migrate run --rm migrate
```

Backup command:

```bash
bash scripts/backup-db.sh
```

Windows local backup command:

```powershell
$env:COMPOSE_FILE="docker-compose.yml"
$env:POSTGRES_SERVICE_NAME="postgres"
.\scripts\backup-db.ps1
```

Known deployment caveats:

```txt
- `.env.production` is intentionally not committed. Create it on the deployment host.
- `.github/workflows/deploy.yml` calls `/opt/apps/vault/repo/scripts/deploy.sh`; because the workflow resets the repo to `origin/master`, that script must stay committed. Pushes changing only `extensions/**` also trigger deployment, since extension implementations moved there under the SDK.
- The deploy script explicitly builds `web`, `collab`, and the profile-gated `migrate` image, then runs migrations with `--build` before starting `web`. This is required because profile-gated services may otherwise use stale images missing new migration files.
- After a successful deploy, `scripts/deploy.sh` prunes stale Docker images older than 24 hours and build cache older than 7 days. It intentionally does not prune volumes, so `vault_postgres` is not removed.
- Code execution: when `.env.production` has exactly `CODE_EXECUTION_ENABLED=true`, `deploy.sh` requires gVisor (`runsc`) to be registered (else the deploy fails), runs `runner/build-images.sh` (skips images whose Dockerfile hash label matches, so the weekly build-cache prune never forces a GHC re-download), then force-recreates `vault-runner` and checks it stayed up. Without the flag it removes any runner. `runner/**` is in the workflow's trigger paths. Job workspaces live in host `/var/lib/vault-runner`.
- Bash backup scripts need Docker available in the shell environment. On this Windows machine, WSL Bash could not see Docker Desktop; the PowerShell backup script works locally.
```

---

## 15. Testing / Verification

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
(caret, Backspace/Delete, Shift-select), block handle and slash menu, rendered
table/callout clicks, typing and phone-keyboard composition, tab scroll/caret
memory, early typing across the collab swap, and the board (quick add, filter,
keys, rename, collapse, subtasks, sheet; phone filter/quick add/subtasks). Not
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
| **Gotcha: verify on `localhost`, not `127.0.0.1`** | Under Next 16 `next dev`, loading a page from `127.0.0.1:3000` returns server HTML but the client never hydrates — the HMR socket fails with `ERR_INVALID_HTTP_RESPONSE` and client components such as CodeMirror never mount, with no page error to explain it. The same page on `localhost:3000` mounts in under a second. Cookies must be set on `localhost` to match | Known | 2026-09-25 |

---

## 16. Known Bugs / Issues

| Status | Issue | Impact | Notes |
|---|---|---|---|
| Open | Strict CSP cannot be enforced yet on statically prerendered pages | Blocks enforcing the report-only policy | Pages prerendered at build time (e.g. `/privacy`, `/terms`) cannot carry a per-request nonce, so every script on them violates the strict policy (44 reports on `/privacy`). Before enforcing, render them dynamically or allow their scripts another way. Dynamic pages report one violation: Zod v4's `allowsEval` probe (`new Function("")`, caught, falls back); `z.config({ jitless: true })` on the client silences it |
| Open | `MarkdownDocument` heading ids are not idempotent across renders | Low — development-only hydration warning | It numbers duplicate heading ids by mutating a `Map` during render, so React's development StrictMode double render gives `x-1` on the client where the server rendered `x`, a hydration mismatch. Only reachable when `MarkdownDocument` is server-rendered *as a client component* and hydrated; real pages render it as a server component (or client-only in the editor), so production is unaffected. Found via the extension playground, which now renders client-only. Fix by deriving ids from document position rather than a render-time counter |
| Fixed 2026-06-30 | Live editor showed "missing" placeholder for a just-pasted public asset embed until reload | Minor — was a preview lag only; server render was always correct | Resolved by the `GET /api/assets/[assetId]/resolve` endpoint + a debounced effect in `MarkdownEditor.tsx` that resolves unknown public embed ids into `assetLinkMap` client-side (see §20, 2026-06-30) |
| Fixed 2026-07-02 | User raw HTML could borrow app CSS classes (`className` allowed on `*` in `safeHtmlSchema`) | Security — a public/shared document could apply Tailwind utilities (`fixed inset-0 z-50 bg-background`) or app classes to paint full-viewport overlays / spoof UI for other viewers | Fixed in Phase 0 of `docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md`: `lib/html-class.ts` (`sanitizeClassList`) now filters the class attribute to `snip-*`/`language-*`/generated content classes via `rehypeSanitizeContent` in `lib/markdown/sanitize.ts`; regression-tested. Security headers/CSP added via `proxy.ts` |
| Fixed 2026-07-27 | The embed editor (`/embed/editor/[docId]`) has no Vault session cookie (framed cross-origin), so saving, private asset `<img>` loads, asset completions/link, the upload endpoint, and wiki-link lookups all silently failed inside it — worst case, `saveMarkdownDocumentAction` (the only persistence path without a live collab room) meant edits were never saved at all | Editing inside the Den embed portal was effectively broken: either a permanent save-error state (collab configured) or silent data loss (collab not configured), plus private asset images 404ing | Fixed by a new multi-use embed session bearer token (`lib/embed-session-token.ts`), minted once per embed page load and accepted as an *identity assertion only* by a new `POST /api/embed/documents/[id]/content` (re-runs `getDocumentAccess`/`canEdit` on every call) plus the four asset/wiki-link routes listed above. See the 2026-07-27 "Fixed the embed editor's cookie-dependent requests" changelog entry |
| Fixed 2026-07-27 | The embed bridge's token-authenticated entry points (`POST /api/embed/editor-session`, `app/embed/editor/[docId]/page.tsx`, `POST /api/embed/documents/[id]/content`) skipped the ban check, because `requireActiveUser()` redirects and so cannot be called from a token-authenticated route | Security/moderation — a banned account could keep reading and editing documents through the embed portal for the life of its tokens (up to the 4h embed session TTL), bypassing admin bans that the whole cookie-authenticated app enforces | Fixed by `isUserActiveById(userId)` in `server/authz.ts` (a non-redirecting, id-based sibling of the `requireActiveUser()` ban check reusing `isUserBanActive`), called in all three places alongside the existing access check; a banned user now gets the same opaque 404 as any other unreadable case. The asset routes already applied the check via `resolveAssetUserFromEmbedSessionToken`, so this was an inconsistency within the embed surface, not a missing concept |
| Known limitation, 2026-07-27 | `GET /api/embed/documents/:id/rendered` can include `<img src="/api/assets/<id>/content">` for private assets the caller can read, but that cached, Den-origin-served HTML snapshot has no way to carry a short-lived bearer token that would still be valid by the time it's viewed | Private asset images will not load for Den's cross-origin viewers in the *cached rendered snapshot*; only public assets render end-to-end there. (The live embed *editor* — a different code path — does now load private asset images, via the embed session token in the `?embed=` query param threaded through `buildAssetContentUrl`/`listAssetResolutionsForDocument`.) | Deliberately unaddressed — out of scope per the Den embed bridge follow-up task. `/rendered`'s HTML is cached and served from Den's own origin, so a token embedded in it would expire in cache; that needs a different design (e.g. an ETag/ conditional re-render, or Den re-fetching per view) |
| Fixed 2026-09-09 | The Live-mode `:::calc` block widget carried `margin: 1rem 0`, which CodeMirror's height map cannot see | Every line **below** a calc block mapped 32px off, so clicks landed a line or two away for the whole rest of the document — and the block itself, being an opaque replace widget, sent every click to its top or bottom | Two separate fixes: the card now renders inside a `.vault-cm-calc-block-frame` that carries the gap as padding (see the §18 invariant on block-widget margins), and the widget maps a click on a rendered row to that row's source line (mousedown records the row, mouseup acts on it only if the selection is empty). See §20, 2026-09-09 |
| Known limitation, 2026-09-09 | Dragging a selection across an inline `:calc[…]` reveals its source mid-drag and reflows the line | Minor — the selection you end up with is valid but not exactly where the mouse was aimed | The calc `StateField` does not participate in the `isMouseSelecting` suppression that `buildLivePreviewDecorations` uses to freeze bold/italic markup during a drag. Fixing it needs a shared pointer-state `StateField` plus a transaction dispatched from `mousedown`, which is a risky change to core mouse handling |
| Known limitation, 2026-07-27 | `GET /api/embed/documents/:id/rendered` omits calendar-block live state and sticker overlays | `:::calendar{...}` anchors render as their fallback (non-interactive) markup and sticker overlays don't render at all in the embed snapshot, since both depend on client-side fetch/hydration that a `renderToStaticMarkup` snapshot never gets | Deliberate per `docs/DEN_EMBED_BRIDGE.md` §B.4 hazard note: prefer omitting a feature over forking the sanitize/render pipeline |
| Fixed 2026-09-18 | `"use server"` modules exported ~26 `…ForUser(userId)` functions that trust a caller-supplied user id | High (latent) | `server/documents.ts` (`listWikiLinkResolutionsForUser`, `getDocumentForUser`, `createDocumentForUser`, `archiveDocumentForUser`, …), `server/folders.ts`, `server/friends.ts`, `server/assets-admin.ts`. Every export of a `"use server"` module is registered as a server action: verified on 2026-09-17 by reading `.next/server/server-reference-manifest.json`, where `listWikiLinkResolutionsForUser`, `getDocumentForUser`, `createDocumentForUser` and `listFoldersForUser` all appear as registered actions. **Not exploitable today**: a scan of all 1759 client chunks found none of their action ids shipped to the browser (`saveMarkdownDocumentAction`, a genuinely client-imported action, *was* found — the scan works). So the only thing standing between an attacker and `listWikiLinkResolutionsForUser("<victim id>")` — which returns the full Markdown of every document that user can read — is that no client bundle happens to contain the id. One convenience import of any of these into a client component would turn it into a live IDOR. Fix: move `…ForUser(userId)` data functions into `server-only` modules and keep `"use server"` modules to session-resolving wrappers. **Fixed 2026-09-18**: `server/documents.ts` (20), `server/folders.ts` (2), `server/friends.ts` (2) and `server/assets-admin.ts` (2) each split into `<name>.ts` (actions, directive kept) and `<name>-data.ts` (no directive), alongside the earlier `server/definitions-data.ts`. Registered actions fell from 141 to 109 and no user-id-taking function remains registered. |
| Fixed 2026-09-24 | Every workspace page load logged a React hydration mismatch ("A tree hydrated but some attributes of the server rendered HTML didn't match the client properties") | Minor so far — React reports it will not patch the attributes up, so some tab chrome is whatever the server guessed until the next client render. No visible breakage observed | Found incidentally while browser-verifying code blocks; **unrelated to that work**, and it reproduces on a plain document page. The component stack points at `WorkspaceTabBar` -> `DndContext` -> `SortableContext` -> `SortableTab`. Likely the same server-safe-defaults-then-restore-`localStorage` dance documented in §9 for panel and tab state, but the mismatch is on *attributes*, which suggests dnd-kit generated ids or ARIA attributes differing between passes rather than the persisted order itself. **Cause**: dnd-kit builds the `aria-describedby` that `useSortable` spreads onto every tab with its own `useUniqueId`, which is a module-level counter rather than React's `useId`. The counter keeps climbing for the life of the server process while it restarts at 0 in each browser, so the server emitted e.g. `DndDescribedBy-7` and the client expected `DndDescribedBy-0`. **Fix**: pass an explicit `id="workspace-tab-bar"` to `DndContext` — `useUniqueId(prefix, value)` returns `value` verbatim when given one, so both sides agree. The live region and hidden description element were never part of it: dnd-kit's `Accessibility` returns `null` until mounted, so they are client-only. **Verified** with a headless browser on `/docs/[docId]`, `/workspace`, and `/gallery`: the attribute is now the literal `workspace-tab-bar` on every tab and zero hydration errors are logged, down from one per page load |
| Fixed 2026-12-02 (found 2026-09-28) | Extension state writes are not validated against the extension's declared state schema | Low today — first-party extensions validate in their own code before saving — but a declared `state` schema promises more than the host enforces | `defineServer({ state })` declarations were only ever read by `createVaultExtensionRegistry().getDocumentStateSchema`, which had no callers; writes are checked only against the generic `extensionStateValueSchema` (`server/document-extensions.ts`). Enforcing them belongs in the state write path, keyed by extension id and state key **Fixed**: `server/extension-state-schemas.ts` enforces the declaration on every write (exact key, else key-less; undeclared keys, other versions and invalid shapes refused); reads keep their own `safeParse` for older rows |
| Fixed 2026-09-28 | `calc_currency` was ignored in Read mode and on public pages | Medium — figures showed in their own currencies where the author declared a reporting currency; Live mode honoured it, so the editor and the page disagreed | `MarkdownDocument` parsed the calc settings from `bodyMarkdown`, which has its frontmatter stripped. Calc's `analyze` now receives the document's frontmatter from the host |
| Fixed 2026-12-05 (found 2026-12-02) | Live mode: double-click inside a rendered table or callout revealed the source with the caret at the block's first character | Minor | `sourcePositionAtPointer` (`live-blocks.ts`): the clicked table cell (row/column → source cell via `markdownTableCells`) or the clicked callout text (rendered text mapped onto the source with `sourceOffsetForRenderedText`); the widgets take pointer events only for the caret lookup |
| Fixed 2026-12-05 (found 2026-12-02) | Live and Read mode: external images without reserved size shifted the page as they loaded after a scroll jump | Visual | `lib/image-size-cache.ts` remembers natural sizes (500 in memory, 300 http(s) URLs in `localStorage` `vault:image-sizes:v1`, only after a real load); Live image widgets estimate their height from it and Read mode's `MarkdownImage` sets width/height. Revisits: Live 211 → 0 px, Read 657.5 → 0 px (Safari-like, no scroll anchoring). A first visit still shifts: the size is unknown |
| Fixed 2026-12-05 (found 2026-12-02) | Live mode smaller items | Minor | Folded callouts toggle from their title in Live (view state kept per source; a chevron in both modes); `/table` selects its first header; a collaborator's caret or selection inside a rendered block rings/tints it with their name (`live-remote-blocks.ts`); HTML paste converts to Markdown (`lib/markdown/html-to-markdown.ts`); missing-asset embeds are a card ("Deleted, in the Bin, or not shared with you"); per-keystroke whole-document scans replaced by a block cache per document/tree that maps blocks through edits which touch no block syntax (performance plan §9) |
| Known limitation, 2026-12-05 | The dev sign-in (`server/dev-auth.ts`) deletes all of the dev user's other sessions | Concurrent Playwright runs (several worktrees or agents) sign each other out: tests time out on `/login` | Run one e2e suite at a time against the shared database |
| Known limitation, 2026-12-05 | HTML paste conversion | Minor | A pasted block inside a list item or quote does not get the item's indent or `> ` prefix; adjacent same-type lists merge; monospace spans outside `<code>` stay prose; footnotes/`<sup>` lose their markup; image sizes are not kept |
| Known limitation, 2026-09-24 | `rehypeCodeHighlight`'s 128 KiB budget is per rendered segment, not per document | Minor — the per-block 32 KiB cap still holds, so the worst case is more synchronous highlighting work on a pathological document, not unbounded work | `MarkdownDocument` splits a document into one `MarkdownSegment` per markdown part (calc blocks, calendar blocks and `![[…]]` embeds each cut the stream), and every segment builds its own unified processor — so each one gets a fresh `remaining` counter, and a transcluded document brings its own on top. Tightening this means hoisting the budget to a per-render context rather than a closure variable. Not worth doing until a document is actually slow |
| Fixed 2026-12-02 | The snippet compiler rejects any `>` in its output, so a child combinator (`.vault-md-ul > .vault-md-li`) or a media range (`@media (width > 600px)`) fails the **whole** snippet ("Compiled output contained markup") | Low — authors must use descendant selectors and `min-width`; the guide's blocked-list only mentions `<`/`>` in values | `lib/snippets/compile.ts` ends with a blanket `<`/`>` check as markup belt-and-braces. Fix by checking only string/value tokens for `<`, or relying on React's `<style>` text handling plus a `</style` check **Fixed**: the output checks (`lib/snippets/compile.ts` twice, `live-aliases.ts`) now refuse only `<`, the one character that can open a `</style>` breakout; tested in `compile.test.ts` |

---

## 17. Important Decisions Made

| Date | Decision | Reason | Files affected |
|---|---|---|---|
| 2026-05-26 | Use Next.js App Router | One deployable full-stack app | `app/`, `package.json` |
| 2026-05-26 | Use Postgres | Reliable self-hosted relational storage | `docker-compose.yml`, `.env.example` |
| 2026-05-26 | Use Drizzle with an empty schema placeholder for Phase 0 | Avoid fake tables before the first real auth/document migration | `db/index.ts`, `db/schema.ts`, `drizzle.config.ts` |
| 2026-05-26 | Keep UI dark-first with switchable themes | User prefers dark mode now, with room for additional themes later | `components/theme-provider.tsx`, `components/theme-toggle.tsx`, `app/layout.tsx`, `app/page.tsx`, `app/dashboard/page.tsx` |
| 2026-05-26 | Use database sessions with Auth.js | Server-side permission checks need stable `session.user.id` from Postgres-backed users | `auth.ts`, `db/schema.ts` |
| 2026-05-26 | Delay Yjs until post-MVP | Prevent complexity before permissions work | docs |
| 2026-09-16 | Folder default tags are materialized into `document_tags` at sync time, never written into a document's frontmatter | A document's Markdown is the author's text; filing it into a folder must not rewrite its body, and moving it out must not leave orphaned tags behind. Resolving inheritance at sync time keeps one source of truth (the folder tree) and costs only a re-sync on the four mutations that change a document's ancestry | `db/schema.ts`, `lib/folder-tags.ts`, `server/content-metadata.ts`, `server/folders.ts` |
| 2026-09-16 | Folder sharing lives inside one Folder settings dialog rather than its own | Both answer the same question — what does this folder impose on everything inside it — and two near-identical folder-menu entries opening two dialogs was the thing that made the menu confusing in the first place | `components/folder-settings-dialog.tsx`, `components/workspace/WorkspaceFileBrowser.tsx` |
| 2026-09-17 | A definition is a document tagged `definition`, not a new content type | Title is the term, `aliases:` the synonyms, `summary:` the hover text. A `definitions` table would have had to re-earn permissions, versions, the Bin, search, backlinks, transclusion, the Properties UI and MCP access, all of which a document already has. The corollary is that there is no new link syntax either: `[[Term]]` already is the reference, and an `unresolved` wiki link already is the write-now-define-later workflow | `lib/definitions.ts`, `lib/wiki-links.ts`, `docs/20_DICTIONARY_EXTENSION_PLAN.md` |
| 2026-09-17 | Wiki links resolve by alias, not only by title | `[[idempotent]]` finding a document titled "Idempotence" is most of what makes the dictionary usable, and aliases already existed in frontmatter and in search. A real title always beats an alias; two aliases colliding is `ambiguous`. No stemming, ever — a stemmer is a language-specific guess that links the wrong document confidently | `lib/wiki-links.ts`, `server/documents.ts` |
| 2026-09-24 | Syntax highlighting runs AFTER both sanitizer passes, not before | Token markup is generated by trusted grammars from text the sanitizers have already escaped, so running it last means `safeHtmlSchema` and `lib/html-class.ts` never have to allow `hljs-*` classes or `<span>` soup. Widening the allowlist to fit generated markup would also let an author hand-write those classes in raw HTML; this way a fence is styled and `<span class="hljs-keyword">` in prose is still stripped | `lib/markdown/code-highlight.ts`, `components/markdown/MarkdownDocument.tsx` |
| 2026-09-24 | Formatting is explicit, local, and never automatic | Format runs only on a click — never on save, on blur, or while typing — because a formatter is a destructive rewrite of text someone else may be editing in the same Y.Text. It also refuses rather than guesses: an unclosed fence, ambiguous container indentation, or any document change during the async round trip aborts the edit instead of replacing newer text | `lib/code/format.ts`, `components/markdown/code-fences.ts` |
| 2026-09-24 | Browser formatting first, native formatters through the later job service | Prettier standalone covers JS/TS/JSX/TSX, JSON, HTML, CSS, and YAML with no server at all, so the Format affordance ships and proves the collaboration-safe edit path before any runner exists. Ruff, google-java-format, Ormolu, clang-format, and CSharpier are real processes and belong with execution in slice 4, behind the same `operation` API | `docs/22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` §5 |
| 2026-09-25 | The runner receives argv arrays, never a shell command | Each profile's fixed argv goes straight to `docker run`. Nothing a document contains is ever parsed as a command line, and the slice 3 bug where `bash -lc` reset `PATH` and made GHC vanish becomes impossible rather than merely avoided | `runner/worker.mjs`, `server/code-runtime.ts` |
| 2026-09-25 | Worker and user routes are separate populations with no overlap | Users authenticate by cookie and are cross-site guarded; runners authenticate by bearer token and worker routes never read a cookie. So a signed-in user's browser cannot claim a job or post a forged result, whatever it sends | `server/code-api.ts`, `app/api/code/worker/*` |
| 2026-09-25 | A lapsed lease becomes `infrastructure_error`, never a requeue | At-least-once delivery means an uncertain failure might have run the code already. Silently replaying user code is worse than asking the user to click Run again | `server/code-jobs.ts` `sweepCodeJobs` |
| 2026-09-25 | The code-execution grant moved from an env list to a per-user column | `CODE_EXECUTION_USER_IDS` meant editing `.env.production` and restarting `vault-web` to let someone run code. `users.code_execution_allowed` (migration `0024`) is set from Admin → Users, re-read on every code request (so revoking is immediate), and defaults off. The env var is ignored. The deployment switch `CODE_EXECUTION_ENABLED` stays in the env file because it also decides whether the deploy builds images and starts a runner |
| 2026-09-25 | The runner is a compose service that holds the Docker socket, not a host process | A hand-started `node runner/worker.mjs` in tmux does not survive reboots or pick up new code on deploy. `vault-runner` is recreated by every deploy. Holding the socket makes it host-root-equivalent — exactly what the host process already was — and it is still never `vault-web`. It gets no `env_file`, only the runner token, so a compromise of it does not hand over the database or OAuth secrets |
| 2026-10-13 | Per-upload size caps moved from env vars to the admin panel | `MAX_IMAGE/PDF/FILE_UPLOAD_BYTES` meant editing the env and restarting. They now live in the single-row `deployment_settings` table, edited under Admin → Assets → Upload limits and read on every upload. Repo defaults and the 95 MiB hard ceiling stay in `lib/config/asset-limits.ts`; the ceiling is deploy-time because it also sizes Next's proxy body buffer. New runtime-tunable deployment settings should become columns on `deployment_settings` rather than env vars |
| 2026-10-13 | Large uploads go browser to R2 with presigned multipart URLs, not through Vault | Cloudflare caps proxied request bodies at 100 MB and Vault buffers single-request uploads in memory. Presigned parts bypass both and keep a home-hosted origin off the data path, at the cost of validating after the fact (re-sniff stored bytes, delete on mismatch) and needing bucket CORS + a lifecycle rule. Chunking through Vault was rejected: same validation story, but every byte still crosses Cloudflare, FRP, and the server |
| 2026-11-23 | The asset Bin is a new `trashed` status, not a `trashed_at` filter | About 25 queries gate on `status = 'ready'`; a new status makes every one of them exclude binned assets with no edit (fail-closed). A nullable column would have needed a new condition in each, and any one forgotten would leak a binned asset |
| 2026-11-23 | Media folders are a separate tree from document folders; media share links are anyone-with-the-link | Agreed with the user for plan 26. Document folders carry a permission cascade, default tags, MCP tools and their own Bin; mixing files in changes all of them, and a separate tree can be unified later. The event-sharing use case is sending a link to people without Vault accounts |
| 2026-11-23 | Grids show derived WebP renditions, never originals, and a rendition failure falls back to an icon tile | A camera dump is gigabytes of originals; thumbnails are ~50 KB. Falling back to the original on a failed render would quietly reintroduce the cost (and the EXIF/GPS the renditions strip), so the fallback is a tile. Renditions are versioned in their key so a format change regenerates instead of migrating, and sit beside the original under `users/` so the existing sweep covers them |
| 2026-11-23 | Binning a media folder bins its whole subtree eagerly, with a marker, rather than hiding contents behind a binned ancestor | Lazy hiding would leave `ready` assets inside a binned folder, so every read path (embeds, gallery, search, MCP, future share links) would need a tree walk to stay correct. Eager marking keeps the fail-closed status rule from the asset Bin, and the marker makes restore exact. Costs one bulk UPDATE per bin/restore |
| 2026-11-23 | The media library renders large folders progressively from one metadata request instead of paginating on the server | Search and filters span every folder and stay instant without a search endpoint; the cost was DOM size, not data (~0.5 KB of JSON per file), and 150-at-a-time rendering fixes that. Server pagination is deferred until a single library passes ~10,000 files |
| 2026-11-23 | Media share-link tokens are derived (id + HMAC under `AUTH_SECRET`), not stored as hashes | Owners need to copy an existing link again, which a stored hash can't give back; deriving keeps nothing secret in the database (a dump can't forge links) at the cost that rotating `AUTH_SECRET` invalidates every media link |
| 2026-11-23 | Video posters are captured in the uploader's browser, not by server ffmpeg | No new service or image on a small home server; the browser already decodes what it can play. A video whose capture didn't happen heals the first time its owner plays it in the viewer; one the browser can't decode stays a tile with a download |
| 2026-11-24 | Server ffmpeg as a poster fallback (revises the row above) | Digicam Motion-JPEG MOVs never got posters because no browser decodes them. The browser still captures first (no server work for what it can play); ffmpeg (`apk add ffmpeg` in the runner image) only extracts one frame for the rest, through the existing 2-slot rendition queue, reading byte ranges from R2 rather than the whole file. No transcoding: such videos still don't play in the browser and download instead |
| 2026-11-27 | Live mode renders by default and shows source only on intent (editing syntax, double-click, ←/→ into a block, Edit source); navigation selects objects instead | Caret- or selection-driven reveal collapsed images, re-flowed tables and re-wrapped links, so the page jumped while reading and selecting; object toolbars replace most reasons to see source | `components/markdown/live-blocks.ts`, `live-object-tools.tsx`, `live-objects.ts`, `MarkdownEditor.tsx` |
| 2026-11-23 | Share links without downloads serve display renditions only (videos may stream) | Camera originals carry GPS and serials; renditions strip them and are far cheaper to serve. Video can't be shown without its bytes, so playback is allowed but `download=1` is not |
| 2026-06-15 | The workspace is a single-browser-tab app: its tabs and panel layout live in cookies (`vault.workspace.tabs.v1`, `vault.workspace.layout.v1`, `lib/workspace-layout.ts`) | Cookies are server-readable, so `/workspace` server-renders the saved layout with no flash of the default. A second browser tab shares the cookie and overwrites the tab set; the owner considered per-tab isolation (sessionStorage) and chose to keep cookies. Do not propose moving this state off cookies or adding per-browser-tab isolation unless the owner reverses it | `lib/workspace-layout.ts` |
| 2026-12-02 | CSS snippets reach Live mode through one served sheet: contract classes widened to their Live decoration classes with `:is()`, and the editor's scope lifted by three classes (`.cm-content.cm-content.cm-content[…]`), rather than giving editor lines the contract classes or lowering the editor's own style specificity | Live lines cannot carry `vault-md-*` (app CSS styles those globally and would restyle every heading line), and lowering the editor theme's specificity would have let other app rules (e.g. `.cm-content span { font-family: inherit }`) take over inline code. The aliases leave read surfaces unchanged; the lift is a constant substitution, never user text |
| 2026-12-05 | Live updates are id-only notices on one Postgres channel, refetched through permission-checked endpoints (docs/29) | No data can bypass authorization, no Redis or new service, a lost notice costs only staleness; audiences are resolved after commit as a superset, so revocations pass their pre-write audience explicitly | `server/live-events.ts`, `server/live-audience.ts`, `app/api/events/route.ts`, `lib/live/` |

| 2026-12-06 | A hidden folder is marked by a leading `.` in its name, not by a schema column (docs/30) | Agents create and recognize one through the existing MCP folder tools with no new parameter, the convention is familiar from filesystems, and it needs no migration. Hidden only removes documents from quick surfaces, never from the tree, search panel or MCP | `lib/folder-paths.ts`, `app/api/content/search/route.ts`, `components/workspace/WorkspaceNewTab.tsx` |
---

## 18. Things Future Agents Should Not Break

Add invariants here as they emerge.

Current invariants:

```txt
- **Anything that can remove edit access must call `notifyCollabAccessChanged`** (`server/collab-access-events.ts`): with the document ids, or the user id when it affects many documents. The collab server re-checks those open sessions at once and closes the ones that lost access; its periodic re-check (2 min) is only a backstop. The edit rule used on the socket lives in `scripts/collab-access.mjs` and must stay in agreement with `lib/permissions.ts`; `Dockerfile.collab` must copy every module `collab-server.mjs` imports. Clients leave presence with an `{ away: true }` awareness state, never `setLocalState(null)` (Hocuspocus 4.1 drops client removals; docs/28 §4).
- Document access must be checked server-side.
- The service worker (`public/sw.js`, production only) must never intercept `/api/` requests, navigations included: a navigation it re-fetches reaches the server as `Sec-Fetch-Site: same-origin` / `Sec-Fetch-Dest: empty`, which `/api/desktop/session` refuses (this broke desktop sign-in in production on 2026-12-01; `lib/pwa/service-worker.test.ts` guards it). The dev server and the browser suite run without the worker, so anything that depends on request headers or caching needs a check against a production build or the live site.
- Desktop sign-in (plan 27 §5, docs/04 §14.6): `/api/desktop/session` redeems a code only for a browser-initiated top-level navigation (`Sec-Fetch-Site: none`, `navigate`, `document`) and never over another user's live session; the code is single-use, PKCE-bound and lives 60 s; the shell reaches the route with a native navigation and never emits or logs the link, code or verifier.
- Shortcuts: a registry default may be `null` (no web default) with a `desktopBinding`; resolve bindings with `resolveKeybindings(overrides, platform)` on the client only (the server cannot know it is the desktop app), so hints never mismatch on hydration.
- **Nothing automatically deletes a stored file of an asset that is not in the Bin.** The daily cleanup's only automatic file deletion is the Bin purge (items binned past `binRetentionDays`); it reports unreferenced files (`orphanObjects`) and never deletes them. Deleting them is the admin action `deleteOrphanedAssetObjects` (Admin → Assets → Storage cleanup), which refuses unless the bucket's marker (`system/vault-deployment.json`) holds this database's `deployment_settings.deployment_id`, the count equals the one the admin reviewed, the database references something in the bucket, and it is at most 10% of the bucket (20 objects in a small one); any asset row in any status protects its key. Every storage-touching step of the cleanup (Bin purge, rendition backfill) also stops when the marker does not match. `scripts/reconcile-assets.mjs --delete-orphans` has the same guards plus `--expect <n>`. Guarded by `server/asset-maintenance.integration.test.ts`, which replays the 2026-12-02 incident.
- A restore (`server/asset-restore.ts`), including Restore from a file, only writes to the requesting owner's own `ready`/`trashed` asset's `storage_key`, only while that key is empty, never into a bucket whose marker names another deployment, and never changes ids, names, folders or visibility. Restoring the original never changes quota or the row's file facts; Restore from a file updates size, format, checksum and the quota (refused past it), all in one transaction after the bytes are verified, and removes its own write if that fails. The only thing it may delete is its own just-written object when verification fails, and only if the key still holds that write (same ETag).
- Development never uses production storage: `.env.local` points at the local `storage` service (SeaweedFS, `docker-compose.yml`); production R2 credentials live only in `.env.production` on the server.
- Desktop windows have separate capabilities: the `main` window may not call the capture commands and the `capture` window may call nothing else; `download_reveal` takes an id issued this run, never a path; the page gets no plugin commands (autostart, global shortcut, notification, updater) directly.
- `WorkspaceToast` is mounted once, in the root layout (so share and public pages can toast); do not mount a second one in the workspace shell.
- Desktop shell (plan 27 §13): the remote origin's native commands never take a filesystem path, run a program or open a non-http(s) URL; capabilities name the production origin only (localhost is granted at runtime in debug builds only); the `VaultDesktop` User-Agent and `data-desktop` only switch UI and never feed a security decision; only `lib/desktop/bridge.ts` touches `window.__TAURI__`; `desktop/` never enters the web image, the web lint/test runs or the deploy paths, and globs excluding it are root-anchored (`desktop/**`).
- Workspace tabs and layout stay in cookies (single-browser-tab design, §17); a second browser tab overwriting them is accepted, not a bug.
- Everything `MarkdownEditor` passes to `<CodeMirror>` (`extensions`, `basicSetup`, `onChange`) must keep its identity between renders (memo/callback). `@uiw/react-codemirror` reconfigures the whole editor whenever one changes, and each reconfigure mounts a fresh theme stylesheet, which restyles the entire page; inline values did that on every keystroke and several times per document open (fixed 2026-12-02, about a third of a tab switch's main-thread time). Likewise the extensions memo depends on the collab session only once the editor is collaborative, and `useLiveContributions` starts from already-loaded modules, so a freshly opened local editor is not rebuilt a moment after mounting.
- Rendered Markdown links stay plain `<a>` (the renderer also serves static and embed surfaces); inside the workspace the editor's Read preview and `DocumentReadingFrame inAppLinks` turn a plain click on an in-app link into `router.push` through `lib/in-app-link.ts`. A new workspace read surface should do the same, or each link click reloads the whole app.
- The asset cleanup may only ever delete bucket keys under `users/` that no `ready` or `pending` asset references, and never one younger than the grace period (`selectOrphanKeys` in `lib/asset-maintenance.ts`, unit-tested). Pending rows must stay referenced: every upload path inserts its row before writing the object, which is what makes "list the bucket, then read references" race-free.
- A CSS grid that holds truncated text (`truncate` filenames, titles) needs an explicit column template such as `grid-cols-1` / `grid-cols-[minmax(0,1fr)]`, at every breakpoint. An implicit `auto` track never shrinks below its content's min-content width, `truncate` text still reports its full length there, and a multi-column (`columns-*`) child reports roughly columns × that width. This made `/assets` and `/gallery` overflow horizontally with real filenames.
- `ASSET_LIMITS.proxyBodyCeilingBytes` and `experimental.proxyClientMaxBodySize` in `next.config.ts` move together, and `directUploadThresholdBytes` must stay below them. `proxy.ts` runs on `/api/assets`, and Next silently truncates proxied bodies past that size (default 10 MB); Cloudflare rejects proxied requests over 100 MB. Only files under the threshold may go through `POST /api/assets`; anything larger must take the direct-to-R2 path, which sends no file bytes through Vault.
- Direct uploads must never become `ready` on the client's word: `completeDirectUpload` re-reads the stored object's size and first bytes and re-classifies them with the same `classifyAssetBytes` as single-request uploads. Presigned part URLs are only issued for the caller's own pending upload, and the presign client must keep `requestChecksumCalculation: "WHEN_REQUIRED"` (otherwise the SDK signs an empty-body checksum and R2 rejects every part).
- Assets with `kind: "file"` (any type, from users granted unrestricted uploads) must only ever be served through `assetDeliveryHeaders` in `lib/asset-delivery.ts`: `application/octet-stream`, `attachment`, `Content-Security-Policy: sandbox`. Never serve them inline or with their stored MIME type; an uploaded HTML/SVG would run script on the Vault origin.
- Private documents must not be exposed through public routes.
- Live mode must not change an object between rendered and source form because the caret or a selection merely arrives at it; reveal goes through `liveRevealField` points. Anything that changes vertical layout (images included) must come from a whole-document `StateField`, never the viewport-only view plugin, or off-screen heights drift and the page jumps while scrolling.
- Real-time collaboration should not be added before core auth/document permissions are stable.
- Secrets must not be committed.
- Admin-only routes/actions must use `requireAdmin()` and must not rely on client-hidden UI controls.
- Active bans must be enforced server-side through `requireActiveUser()` or stronger guards on protected mutations.
- New UI should use theme tokens (`background`, `foreground`, `card`, `border`, `muted`) rather than hard-coded one-off colors unless there is a deliberate design reason.
- The workspace document editor should keep toolbar, live presence, title, editable surface, preview surface, and fallback save state inside one centered editor column. Avoid reintroducing independent max-width children that drift out of alignment.
- Workspace routes should keep shell chrome fixed in the viewport. Avoid replacing `h-dvh`, `min-h-0`, or region-level `overflow-y-auto` with page-level `min-h-screen` patterns that make the whole browser body scroll.
- Uploaded assets must stay private by default. Do not insert raw R2 URLs into Markdown, do not expose public R2 bucket/custom-domain reads for private assets, and do not make document publishing automatically publish embedded assets.
- Agent action handlers (`actions` in each `extensions/<name>/server.ts`) must stay pure functions of `(input, ctx)` — never import `db` or server-only modules into them. All capabilities must arrive through the sandboxed `ExtensionAgentActionContext` built in `server/extensions.ts`, whose state API is bound to the action's own `extensionId`. This keeps `catalog.ts` client-importable and is the sandbox boundary for future third-party/hub extensions; do not let a handler reach another extension's state or the raw DB.
- Core (`app/`, `components/`, `lib/`, `server/`) never imports an extension's folder, only the generated `extensions/manifests.ts` / `registry.client.ts` / `registry.server.ts` via `lib/extension-host`; code under `extensions/<name>/` imports only its own folder, `@/lib/extension-api`, `@/components/ui` and `@/lib/utils`. Both are ESLint `no-restricted-imports` rules in `eslint.config.mjs`; their `MIGRATION_ALLOWLIST_*` arrays are empty since Phase 25 closed (2026-09-28) and must stay empty: a crossing is fixed by adding to the SDK, never by allowlisting. Never import `lib/extension-host/server.ts` or `extensions/*/server.ts` from client code: that is what keeps agent handlers out of the browser.
- Agent actions stay unique, namespaced under their extension, and within its declared permissions; `assertAgentActionInvariants` in `lib/extension-host/server.ts` throws at load otherwise, and the contract test runs it. Core reads extensions only as manifests and server modules (no adapter shape): add a field to the manifest or a helper to `lib/extension-host/`, not a registry wrapper.
- Task syntax (`[/]`, `[-]`, `:due[…]`, `:done[…]`) is core Markdown and renders regardless of the Tasks switch. The `:::tasks` block is SDK syntax; its `scope=doc` receives only the containing document's source, while `scope=all` must query the current signed-in viewer's owned tasks and must never fetch on public, share, guide or embed surfaces. Workspace Tasks UI remains core until the SDK supports workspace-panel contributions.
- Zod 4 `z.discriminatedUnion` builds its lookup lazily: a duplicated variant does not fail at import but throws on the first parse. Keep task-change input schemas in `lib/tasks/change-schema.ts` (not inside a `"use server"` file) so `change-schema.test.ts` parses every `TaskChange` variant; add a test like it for any new discriminated union on a server-action boundary.
- Workspace task writes go through `runTaskWrite` → `runTaskOperationAction`; do not add a second write path or per-surface optimistic state. Optimistic patches must stay keyed by document + exact line text, never by ordinal: deletes, moves and recurring completions renumber the tasks after them.
- Live notices (`docs/29_LIVE_UPDATES_PLAN.md`) carry topics and ids, never data, and are advisory: clients treat a notice as "refetch through the permission-checked endpoint", never as content. `u` (recipients) never reaches a browser. `tasks` notices resolve to document owners only. A write that can take visibility away must pass the users who lose it (computed before the write) as `users`, because audience resolution runs after commit.
- A render module (`extensions/<name>/render.tsx`) holds definitions and lazy `load: () => import(...)` loaders only, never a static import of a `"use client"` file (the contract test enforces it), and only the client-side `ExtensionBlockHost` may import `extensions/registry.render.ts`. Server code that can reach a block's `import()` makes Next bundle that component into the page's entry chunk; that is what previously put the calendar and the whole client Markdown stack on every public page. Which `:::name` lines are blocks comes from manifest `syntax.blocks`; `syntax.containers` (`:::calc`) are never host leaf blocks. The same trap applies to client host components rendered on every read surface: `ExtensionLinkHost` must load `MarkdownDocument` dynamically, or react-markdown and KaTeX return to every public page's entry. Likewise `lib/extension-host/blocks.ts` must stay parser-free (the remark planner lives in `plan.ts`), because the client hosts import it.
- `/embed/editor/[docId]` must never read the Vault session cookie (`auth()`) — Den frames it cross-origin and iOS Safari blocks third-party cookies. The acting user comes only from a verified, single-use `?boot=` token; the room-token role must always be re-derived from `getDocumentAccess` at render time, never trusted from the boot token or client.
- `frame-ancestors`/`X-Frame-Options` for `/embed/...` are set centrally in `proxy.ts` + `lib/security/csp.ts` (`EMBED_FRAME_ANCESTORS`, default `https://den.ems-place.com`). Every other route must keep `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN` exactly as before — do not widen the embed carve-out to match on anything broader than the literal `/embed/` path prefix.
- The enforced `Content-Security-Policy` for every route except `/embed/...` lives in `next.config.ts` `headers()`, never in `proxy.ts`. Next copies each header the proxy sets on a response onto the request, and the renderer takes its script nonce from the request's `Content-Security-Policy` before its report-only one; a nonce-less enforced policy set by the proxy therefore hides the nonce and Next stops nonce-ing its own scripts (every framework script then violates the strict policy). `/embed/...` keeps its enforced policy in the proxy because `EMBED_FRAME_ANCESTORS` is only available at runtime.
- Boot tokens (`lib/embed-boot-token.ts`) are single-use by design (`server/embed.ts`'s `embed_boot_token_uses` jti insert) — a page refresh of `/embed/editor/[docId]` is expected to fail with the "session expired" view, not an error. Do not add a way to reuse or extend a boot token; Den is expected to call `POST /api/embed/editor-session` again for each open.
- The embed session token (`lib/embed-session-token.ts`) is an identity assertion ONLY — it must never substitute for a permission check. Every route that accepts it (`POST /api/embed/documents/[id]/content`, the asset content/completions/link/upload routes, `/api/documents/wiki-links`) must re-run the real DB check (`getDocumentAccess`, `getReadableAsset`, `canEditDocumentWithOptionalShareLink`) against the token's `vaultUserId` on every call — never infer access from the token's mere presence or validity. `POST /api/embed/documents/[id]/content` additionally must reject a token whose `documentId` doesn't match the route param, so a token minted for one document can never authorize a write to another.
- Do not reintroduce cookie-based auth (`SameSite=None`, CHIPS/`Partitioned`, Storage Access API) for the embed editor's in-iframe requests — iOS Safari blocks third-party cookies regardless, which is why the embed session token exists. Cookie identity stays the primary path everywhere else; the token is checked only as a fallback when there is no session cookie.
- `lib/permissions.ts`'s `isMemberOfGroup()` (inside `getDocumentAccess`) and `scripts/collab-server.mjs`'s `onAuthenticate` `group_members EXISTS` clause must be kept in exact agreement — both key off `documents.owning_group_id` + a matching `group_members` row for the acting user. They are two independent implementations (TypeScript vs. hand-written SQL) with no shared code path; if you change one, re-derive the other from it and re-read the diff side by side. This is the entire mechanism that makes group-membership revocation take effect at all — a divergence here means a removed member either keeps editing forever (SQL twin too permissive) or a valid member gets locked out (too strict).
- Group membership must never grant more than `editor` in `getDocumentAccess`. `canShare`/`canDelete`/`canPublish` must stay derived only from `isDocOwner` (a direct `document_permissions` `owner` row) — do not add a group-role branch to those three fields. This mirrors the pre-existing folder-inheritance rule at the same chokepoint.
- Group-scoped owner-op routes (`/api/embed/groups/:id/members`, its `DELETE` sibling, and the clone/create branches of `POST /api/embed/documents`) must always verify `groups.serviceId` equals the calling service's own id (`getServiceOwnedGroup` in `server/services.ts`) before reading or mutating a group — a service-token bearer only proves *which service* is calling, never that it may touch a particular group. Return the same opaque `not_found` for a nonexistent group and a group owned by a different service.
- `services.principalUserId` must never be deletable while it owns groups/documents — that's why its FK uses `onDelete: "restrict"` rather than `cascade` (the only `users.id` reference in the schema that isn't cascade). Do not "fix" this to cascade; a human owner's account deletion must never be able to destroy a service's group-owned documents, and a service principal is never a human owner in the first place.
- The service principal (`scripts/seed-service.mjs`) must never be able to sign in: no `accounts` row, and an email under the RFC 2606 `.invalid` TLD. Do not add sign-in affordances for it, and do not enable `allowDangerousEmailAccountLinking` anywhere in `auth.ts` — the principal's un-sign-in-ability currently also depends on that flag staying off.
- Every in-document completion source (slash `/`, directive `:::`, calc operands) must decide "is this inside code / inside frontmatter?" through `components/markdown/completion-context.ts`, not its own copy. They overlap in the same buffer; a source with its own answer will pop a menu over text another source treats as inert — which is exactly how a document that merely *shows* `:calc[…]` syntax ends up having that syntax completed at its author.
- The `:::` menu must stay shut anywhere a `:::` would *close* an open directive block (`isInsideExtensionContainer` in `lib/extension-host/blocks.ts`, for every installed container). The menu's own Enter key is the hazard: an author typing `:::` to close a `:::calc` block and pressing Enter would otherwise insert a nested block. Note the deliberate split from calc's `findCalcBlockBody` (`extensions/calc/lib/scan.ts`), which excludes both fences because the operand menu must only complete inside a statement — do not merge the two predicates.
- The calc operand menu and the rendered values must agree about what a document binds, which is why both go through `locateCalcOccurrences`. Scope is judged per statement via `sourceFrom` (every statement in a block shares the block's `from`, so using `from` collapses scope to all-or-nothing), and names come from the real `evaluateDocument` rather than a `name =` pattern match — a binding whose expression failed does not bind, and offering it would suggest an expression that renders `unknown-name` the instant it is accepted.
- Folder-inherited tags must never be written into a document's Markdown frontmatter, and the Properties panel's tag field must never contain them. Any new mutation that changes a document's folder ancestry has to call `server/folders.ts`'s `resyncDocumentTags` for the affected documents, or `document_tags` silently goes stale and search starts lying — the four existing call sites (default-tags edit, folder move, document move, folder delete) are the complete list today.
- Yes/no confirmations use `ConfirmDialog` (`components/ui/confirm-dialog.tsx`), not a hand-built `Dialog` or `window.confirm`, and dialogs inherit the shell from `components/ui/dialog.tsx` (radius, border, background, sans-serif title) instead of overriding it per dialog; size, padding and overflow overrides are fine.
- Never reference a repo-internal document (`docs/NN_*.md`, `project-knowledge.md`, `AGENTS.md`, `CLAUDE.md`) from anything a Vault user can read: UI copy, extension descriptions, dialog text, or a guide under `content/docs`. A reader cannot open a repo file, so the reference is a dead end. User-facing documentation belongs in `content/docs`, which is compiled into the in-app guides; `lib/repo-docs.test.ts` fails the build if a shipped guide points at one.
- Inline directive keys come from one traversal (`visitDirectives` in `lib/markdown/directives.ts`) shared by the collector and the render plugin, and piece numbers from one `DirectivePlanState` per `MarkdownDocument` render. Never collect or key occurrences any other way, or a value renders another occurrence's result.
- Nothing may decide "is this a definition?" by parsing a document's Markdown. The `definition` tag can arrive from a folder's `default_tags`, and folder-inherited tags live only in `document_tags` — so a definition filed by folder has no trace of the tag in its own text. The flag is resolved server-side into `WikiLinkResolution.isDefinition` (`buildWikiLinkResolutionMap` in `lib/wiki-links.ts`, fed by `listDefinitionDocumentIds` in `server/documents.ts`); every renderer reads it from there. `preview` follows the same rule and is only ever set alongside it.
- `buildWikiLinkResolutionMap` must build one resolution per document and reuse it for every key that document claims (`doc:`, `public:`, title, alias). It used to construct the object twice — once for the doc key, once again in the title loop — which is exactly how a newly added field reaches some keys and silently misses others.
- A CodeMirror block widget (`Decoration.replace({ block: true })`) must never carry vertical margin on its root element. CodeMirror measures it with `getBoundingClientRect()`, which excludes margins, so the height map under-reports by exactly that amount and EVERY line below it in the document maps to the wrong position — clicks land a line or two off across the whole rest of the page, far from the widget itself. Use `applyStableBlockWidgetSpacing` in `components/markdown/live-blocks.ts`, or express the spacing as padding.
- Agent-facing operating rules live in `AGENTS.md`, and skill bodies live in `.agents/skills/<name>/SKILL.md` indexed by `.agents/SKILLS.md`. `CLAUDE.md` and `.claude/skills/*/SKILL.md` are thin pointers and must stay that way — the moment a rule or a procedure is written only in a vendor file, every agent that does not read that file (Codex reads `AGENTS.md` and nothing else here) silently operates without it. When you add a hand-written skill, add its row to `.agents/SKILLS.md`, or no agent without a skill loader will ever find it.
- Never identify a code fence by scanning line text for ``` or by counting delimiters down the document. Both were removed in 2026-09-24: a `^```` regex cannot tell a real delimiter from a literal one inside a longer fence, misses `~~~` fences entirely, and a running boolean desynchronizes the rest of the file the moment one fence is unclosed. Resolve the `FencedCode` node instead — `codeFenceAt` and `codeFenceLineNumbers` in `components/markdown/code-fences.ts`. Format and any future Run must also never address a block by its ordinal index.
- `rehypeCodeHighlight` must stay LAST among the rehype transforms that touch code, after `rehypeSanitize` AND `rehypeSanitizeContent`. Moving it earlier, or adding `hljs-*` to `lib/html-class.ts` so it can run earlier, hands authored raw HTML the same token classes trusted grammars emit. It also must keep skipping `<code>` nodes with non-text children, which is what guarantees it only ever highlights already-escaped source.
- Anything a code block renders in Read mode must survive `renderToStaticMarkup`, because `/api/embed/documents/[id]/rendered` serves that markup to clients which never hydrate it. Interactive controls belong behind the `useSyncExternalStore` hydration gate in `components/markdown/CodeBlock.tsx`; do not add a handler-bearing element outside it.
- A Format edit must stay one undoable step. It is dispatched with `isolateHistory.of("full")` and bracketed by `undoManager.stopCapturing()` on both sides, because Yjs' UndoManager groups by elapsed time — without the brackets a format lands in the same undo entry as whatever the author typed a second earlier, and one Ctrl+Z throws away both.
- **Nothing in `server/code-jobs.ts`, `server/code-runtime.ts` or `server/code-api.ts` may gain a `"use server"` directive.** Their functions take a caller-supplied `userId` or worker identity, and every export of a `"use server"` module is a registered server action — the exact IDOR shape fixed on 2026-09-18. They are `server-only`; routes authenticate and then call in.
- `server/code-runtime.ts` must never be imported from client code. It holds image names and argv; the public half of the catalog is `lib/code/languages.ts` and `lib/config/code-execution.ts`. A fence's info string resolves to a catalog id, and only a catalog id can select a profile — never the other way round.
- Completion and heartbeat must keep requiring the **current** `attempt_id`. That check is the entire defence against a reclaimed attempt's late result overwriting the recorded outcome.
- Admission and claiming must keep their advisory locks. Each counts rows and then acts on the count; without the lock, concurrent requests from separate processes both pass the check.
- The in-container `timeout --signal=KILL` backstop in `runner/worker.mjs` must stay. The worker's own timer dies with the worker, and without the backstop an infinite loop outlives a crashed supervisor indefinitely.
- A sandbox gets `HOME=/tmp` and nothing else from the runner's environment. The runner token must never be passed into a container.
- Run output is inert text: rendered with `textContent`, escape sequences stripped on the way into the database. Never `innerHTML`, never Markdown, and never into document content.
- The CSS snippet scope attribute goes on the rendered document body only: the read canvas, or CodeMirror's `.cm-content` in Live mode. Never on a wrapper around the whole editor (it holds the gutters, tooltips, autocomplete, search panel and block handle), and never in Source mode. Renaming a `vault-cm-preview-*` class that `lib/snippets/live-aliases.ts` maps is a contract change.
```
- `vault-runner` in `docker-compose.production.yml` must never get `env_file: .env.production` or any credential besides `CODE_RUNNER_TOKEN`. It holds the Docker socket; anything else it can read, a sandbox escape can read too.
- Live-mode code-block chrome (the corner ▶ and the language label) lives on the fence's own delimiter lines and is absolutely positioned inside them. It must not add height: CodeMirror measures lines, so a widget that grows a line shifts every click below it.
- Settings sections must not be returned as rendered pages from a server action: client components reachable only through an action's result are absent from the route's client manifest and fail at runtime ("Could not find the module … in the React Client Manifest"). The action returns `SettingsData`; `components/settings/settings-pages-view.tsx` builds the pages on the client and is `import()`ed on first open. A smaller build manifest is not proof a deferral works.
- Pages pass `wikiLinks` through `pruneWikiEmbedBodies` with their own Markdown, so only transcluded documents' bodies reach the client (`WIKI_EMBED_RENDER_DEPTH` levels, shared with `MarkdownDocument`). A new surface that renders embeds must do the same, and the editor's `?embed=` fetch must keep going through the read-scoped `listWikiLinkResolutionsForUser` maps.
- `reindexDocumentTasks` with `onlyIfStale` (the read-path refresh) must skip an index stamped at the same `updated_at`; live writes (`reindexAfterWrite`) must keep the strict `>` so fresher Yjs text under an equal stamp still replaces the index.
- A collapsed desktop side panel stays mounted (uploads belong to it). Panels gate refreshes with `useVisibleRefresh` instead of unmounting; the CSS-hidden desktop copy below its breakpoint is not mounted after hydration unless it was shown before.
- Asset Bin: only `ready` assets are readable by anyone but the owner, and only `trashed` by the owner. Quota and the orphan sweep must keep counting `trashed` (`STORED_ASSET_STATUSES`, `REFERENCED_ASSET_STATUSES`), or binned bytes get deleted early or quota drifts. Every lifecycle transition is a conditional update whose source statuses come from `transitionSources`; quota moves only by the rows the update returned. Any new object key written under `users/` (thumbnails, renditions) must be recognised by the orphan sweep before the first one is written.
- Renditions: grids and panels must use `thumbUrl`/`displayUrl`, never the original `url`. A new rendition name, size or format means a new entry in `RENDITIONS` and a `RENDITION_VERSION` bump, and `scripts/reconcile-assets.mjs`'s `RENDITION_NAMES` must match (a test enforces it) or its orphan cleanup deletes thumbnails. Rendition objects are written before the row says `ready`; only the sweep's grace period protects them meanwhile, so never shorten `orphanGraceMs` below a render's worst case.
- Media folders: nothing `ready`/`active` may sit inside a `trashed` folder. Any new path that makes an asset `ready` or moves it must use `liveFolderOrRoot` or check the target folder is live; any new folder mutation must go through `mutateTree` (advisory lock + `lib/asset-folders.ts` checks). Correlated SQL subqueries against `asset_folders`/`assets` must name their tables explicitly — Drizzle renders column refs in select fields unqualified, which silently binds to the inner table (this broke the Bin counts once).
- Media library selection: the page adopts `?asset=` only when the URL value *changes* to an id the selection doesn't already hold. `useSearchParams` lags `history.replaceState` by a render, so comparing with the page's own last write re-selects a stale id and wipes multi-selections (a browser test caught exactly this).
- MCP OAuth: the authorization server only ever redirects to a redirect URI that is registered for the client (exact match) and passes `checkRedirectUri`; every other failure ends on `/oauth/error`. MCP rate limits, usage and revocation are keyed by grant (`clientId + userId`), because tokens rotate hourly. MCP log lines and the usage store must never carry tool arguments, results, error messages or tokens.
- Media share links: every public read (`/s/<token>`, its zip, and `?s=` on the content route) must go through `resolveShareToken` and then `getAssetViaShare`/`isFolderInShare`; never trust an asset or folder id from the page on its own. Keep the same 404 for every failure. Any new object kind served to link visitors must default to renditions, not originals. Changing `AUTH_SECRET` breaks every media link (say so in deploy notes).

---

## 19. Next Best Tasks

Keep this short and current.

Live updates (Phase 30, `docs/29_LIVE_UPDATES_PLAN.md`): implemented
2026-12-05, not yet browser-checked. Before shipping, run the dev stack and
check by hand with two tabs (and two users) that renames, moves, shares,
uploads, publish and settings changes appear without reload, then
`npm run test:e2e`. Follow-ups are in the plan's §5.

Performance (Phase 27): run the slice 0 baseline in
`docs/25_PERFORMANCE_AND_RESOURCE_USAGE_PLAN.md` §4 on a representative corpus
before more tuning, then the remaining items in §7 — the document page's
server-side body reads for headings/anchors first.

For the code-block initiative, slices 1-5 of
`docs/22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` are implemented and **run on the
mini-PC under gVisor** (Python and Haskell confirmed by hand, 2026-09-25). The
runner is now deployed automatically as `vault-runner`, and the grant to run
code is an admin toggle.

Next, in this order:

1. **Runner confirmed up (2026-11-30)**: the 2026-11-30 deploy log shows `runner vault-runner up: http://web:3000 runtime=runsc profiles=python-3.12,node-22,java-21,ghc-9.6,gcc-14-c,gcc-14-cpp`; the owner has the execution grant and reports code running fine in production.
   Left on the server: remove the dead `CODE_EXECUTION_USER_IDS` line from `.env.production` if it is still there.
2. **Per-language pass under gVisor: done (2026-11-30).** The owner ran every
   profile (Python, JavaScript, Java, Haskell, C, C++) in production and all
   work, including Format and Input.
3. **Slice 6**: the two-worker scheduling test and user-facing guides.

Contention is still unmeasured: every timing assumes the Minecraft server is
stopped.

For tasks and the agenda (`docs/24_TASKS_AND_AGENDA_PLAN.md`, tracker Phase 26),
slices 1-6 are implemented and slice 7 code is complete: six MCP actions, Markdown
tasks in Calendar's upcoming-task action, and Calendar events in the agenda.
Next: browser regression after the extension SDK merge, then deferred features
(assignment/shared documents, start dates/ranges and reminders,
and Calendar-event migration). Read-mode checkbox editing, Daily note capture, priority and recurrence are implemented.
Authenticated browser verification remains for these follow-ups.

```txt
1. Click through folder default tags in a running app: set tags in the Folder settings dialog, confirm the locked chips appear in a descendant document's Properties panel, and confirm a folder move, a document drag between folders, and a folder delete each leave `document_tags` correct (the resolution and re-sync helpers are verified against real Postgres; the four server actions wrapping them are not).
2. Review the proposed definition UX in `docs/21_DEFINITION_AUTHORING_AND_PREVIEWS_PLAN.md`, then start its visual-repair slice. The original dictionary slices are already implemented; remaining browser verification is recorded in tracker Phase 21.
3. Work through `docs/13_SETTINGS_AND_EXTENSION_BROWSER_PLAN.md` until the settings modal, user settings storage, extension settings storage, local extension browser, runtime gating, and no-op stickers manifest are complete.
4. Add robust source reveal and drag-selection tests for Live block widgets.
5. Evaluate whether standalone asset embeds should move from the viewport plugin into the Live block registry after selected-asset formatting remains stable.
6. Add focused tests around asset privacy: owner, collaborator, public asset, private embedded asset in public document, and deleted asset cases.
7. Add richer gallery filters for public documents and public assets after tags/categories are designed.
```

---

## 20. Changelog

The dated change log lives in **`docs/CHANGELOG.md`** (moved out of this file
on 2026-12-01; it had grown past 300 KB). Append one row there per unit of
work, as the `update-docs` skill describes.

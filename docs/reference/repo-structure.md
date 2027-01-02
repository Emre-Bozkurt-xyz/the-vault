# Repo structure and file map

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §3
> ("Repo Structure"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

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
| `server/asset-folder-access.ts`, `server/asset-folder-sharing.ts`, `lib/media-rights.ts` | Media folders shared with people (docs/39): the one answer to "what may this user do in this folder"; members and the join link; and the client-side twin that decides which actions to show (unit-tested, never trusted) |
| `app/api/assets/folders/[folderId]/people/route.ts`, `join-link/route.ts`, `app/join/[token]/page.tsx` | Owner: list, add, change and remove people, and the invitation link; a member's `DELETE` without `userId` leaves. The page asks a signed-in user before joining |
| `components/share/SharePeople.tsx`, `ShareParts.tsx`, `useCopyLink.ts` | What every Share dialog is built from (documents, document folders, media): adding and listing people, link rows, role menus, copying a link |
| `components/assets/FolderPeopleSection.tsx`, `useUploadAccept.ts` | A media folder's people and invite link; what the library's file pickers accept (HEIC left out on iPhones and iPads, where Safari then sends a JPEG) |
| `server/heic-decode.ts` | HEIC to an upright PNG through ffmpeg and a private temporary file; used by the renditions and MCP `read_asset` |
| `app/api/assets/[assetId]/poster/route.ts`, `lib/video-poster.ts`, `server/video-frames.ts` | Video posters: browser capture (upload time, or from the viewer's playing video), the owner-only endpoint that re-encodes them as renditions with clamped duration/size, and its `?generate=1` server fallback (ffmpeg/ffprobe) for codecs the browser can't decode |
| `components/assets/ShareLinkDialog.tsx`, `components/share/SharedMediaGallery.tsx` | The owner's Share dialog and the public gallery (reuses `MediaViewer` with `allowOriginals`). With downloads on, the gallery has selection (hover tick circles, Ctrl/Shift-click, phone long-press or Select; Esc, Ctrl+A, Back on a phone) and a bottom bar that downloads the selection file by file or as one zip, per-file download on tiles/rows, per-subfolder zips, and a Download button on single-file links; progressive rendering, name search from 24 files, phone "‹ Parent" crumb, "View only" badge when downloads are off |
| `lib/bulk-download.ts`, `components/assets/useBulkDownload.ts` | Several files downloaded one after another as separate files (`runSequentialDownloads`, 450 ms apart so none is dropped; unit-tested) behind a hook with progress and Stop. Used by the share page's selection bar and the library's (selection bar Download, "Download N files" in the selection menu and Details panel, `D`) |
| `lib/zip-names.ts` | Zip entry naming: folder paths, reserved characters, no escaping the zip, "(2)" for clashes |
| `lib/media-library.ts` | Pure browsing rules (unit-tested): view formats, sort orders incl. "taken", file-manager selection (`applySelectionClick` replace/toggle/range, `selectAll`, `pruneSelection`), viewer `stepIndex` |
| `lib/exif-date.ts` | Bounds-checked EXIF reader for "date taken" (`DateTimeOriginal` → `DateTimeDigitized` → `DateTime`), wall clock kept as UTC; tested on sharp-written files and garbage |
| `components/assets/MediaItemViews.tsx`, `MediaViewer.tsx` | The four list renderers (masonry, grid, list, details table with sortable headers) with selection circles, drag and progressive rendering; and the full-screen viewer |
| `lib/asset-folders.ts` | Pure media-folder rules (unit-tested): name normalisation, `uniqueFolderName`, tree walks (`folderPath`, `childFolders`, `descendantFolderIds`, `subtreeHeight`), `checkFolderMove` (cycles, depth 32, name clashes), `planFolderUpload` (dropped directory → folders + file targets, OS junk skipped), `parseMoveRequest` |
| `server/asset-folders.ts` | Media folder domain: create/rename/move/bin/restore/delete-forever under a per-user advisory lock, `withTree` (limits and roles inside the owner's lock), `requireUploadDestination` for upload routes, `listFoldersForUser`, `listSharedLibrary` (what others share with the user, unshared parents masked), `listBinFoldersForUser` (with counts/bytes), `emptyMediaBinForUser`, `purgeExpiredBinFolders` |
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
| `components/document-share-dialog.tsx` | Document Share dialog: people, people through folders, and the document's one link |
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
| `extensions/kitchen/` | The Kitchen extension (`docs/32_KITCHEN_PLAN.md`): `lib/` is the pure model (`pantry.ts` format and line edits, `freshness.ts` shelf-life rules and states, `quantity.ts` numbers and units, `ingredients.ts` the ingredient-card parser, `match.ts` recipe-to-pantry matching, `quick-add.ts` free input, `ops.ts` the operations UI and agents share, `blocks.ts` containers inside a whole document, `kitchens.ts` kitchens across documents, `rules.ts` the `.kitchen` rules note, `recipes.ts` coverage and recipe ranking, `steps.ts` steps and timers for cook mode, `cook.ts` the "I made this" plan and the cook log in words, `dashboard.ts` the Food dashboard snapshot, `paste.ts` pasted lists and wrapping a list as a pantry, `agenda.ts` expiries for the Tasks agenda; `rules.ts` also holds the waste log); `pantry/` is the `:::pantry` widget, one file per piece (`docs/33_KITCHEN_POLISH_PLAN.md` §4.2): `PantryBlock.tsx` the block and list (the registered component; edits through `editBody` in Live mode, `editPantry` in Read mode), `PantryRow.tsx`, `PantryDock.tsx` (find-or-add and cart, in the host's `ExtensionDock`), `ItemSheet.tsx`, `ShoppingSheet.tsx`, `TriageSheet.tsx`, `PasteSheet.tsx` (pasted lists), `shared.ts` (types and row helpers); `ui/` is the shared parts every Kitchen screen uses (`Sheet`, `Row`, `Menu`, `controls.tsx` with `Button`, `IconButton`, `Chip`, `Segmented`, `Stepper`, `Checkbox`, `Select`) and `words.ts`, the word list and date wording (pure; `lib/` uses it too); `IngredientsBlock.tsx` is the `:::ingredients` card (scaling, units, coverage, match confirmation, missing to the list), opening `CookMode.tsx` (full-screen steps and timers) and `MadeThis.tsx` (deductions, leftovers); `FoodBlocks.tsx` is the dashboard leaf blocks (`:::kitchens`, `:::use-soon`, `:::shopping`, `:::cookable`, `:::recipes`) sharing one snapshot; `Ring.tsx` the freshness ring both widgets use; `server.ts` has the agent actions and the UI-only ones; styles in `app/styles/kitchen-ui.css` (tokens, `.vault-kitchen-*` shared parts, `.vault-cm-pantry-rendered` / `-ingredients-rendered`), `kitchen-pantry.css` (`.vault-pantry-*`), `kitchen-recipe.css` (`.vault-ingredients-*`, `.vault-cook*`, `.vault-made*`) and `kitchen-food.css` (`.vault-food-*`, the dashboard's `.vault-cm-*-rendered`), imported by `app/globals.css` after `components.css` in the same `components` layer |
| `extensions/calc/` | The calc extension (Phase 25 slice 6): `lib/` holds the engine (tokenizer, parser, evaluator, exact decimal, `elementary.ts` for powers, roots and logarithms, FX math, presentation, `document.ts` over the host's occurrences, `scan.ts` on the SDK container scanner); `analyze.ts` evaluates a document once for Read mode; `CalcInline.tsx`/`CalcBlock.tsx`/`CalcValue.tsx` render; `live.ts` draws values in Live mode; `completions.ts` offers operands (names bound *above* the statement, functions, ISO codes where one can go); `editor.tsx` has `vault.calc.insertBlock` and the toolbar button; `server.ts` has `loadRenderData` (FX table for `calc_rate_date`) and the agent actions |
| `components/markdown/completion-context.ts` | `isInsideCode` / `getFrontmatterEndLine`, shared by all three in-document completion sources so they agree on where a menu may open. They overlap in one buffer; a source with its own answer would pop a menu over text another source treats as inert |
| `components/markdown/live-block-wrappers.ts`, `live-gaps.ts`, `live-lists.ts` | Live mode's structure (docs/35): block wrappers with Read's elements and classes, blank lines between blocks closed up, list editing commands and hidden indentation |
| `components/markdown/live-blocks.ts` | Syntax-aware CodeMirror Live Preview block scanner and direct decoration field; detects `:::assets` groups, Obsidian-style callouts, standalone document embeds, GFM tables, and display math through registered core `LiveBlockSpec`s while ignoring fenced code blocks, renders inactive blocks through `StateField<DecorationSet>` widgets, and reveals literal source when the cursor enters the block |
| `lib/visuals/`, `components/markdown/visuals/`, `app/visual-frame/[kind]/route.ts` | Drawn fences (`docs/reference/editor.md`): core's `svg` and `html render`, the remark mark, warnings for agents (`check.ts`); `VisualBlock`, its script-free frame, and the isolated frame for scripts and tools with its route |
| `lib/visuals/variables.ts`, `lib/snippets/{variables,classes,properties}.ts` | The variables, classes and properties each styling surface has; shared by the frame or compiler, completion and tests |
| `lib/extension-host/fences.ts`, `components/extensions/ExtensionFenceHost.tsx`, `scripts/copy-extension-vendor.mjs` | Which fences are drawn and by whom; the host for extension-drawn ones; copies the libraries they isolate (`vendor.json`) to `public/vendor/` (ignored by git) |
| `components/markdown/completions/`, `lib/code/completion/` | Completion inside code and the menu's keys (`docs/reference/editor.md`): `code-source.ts` routes by language, `css.ts` and `markup.ts` are Vault's, `languages.ts` is JavaScript, Python and SQL, `text-languages.ts` the rest, `std.ts` the standard libraries |
| `scripts/generate-{css-values,std-lists,ts-lib}.mjs`, `scripts/std-lists/` | Write the generated lists in `lib/code/completion/`; run by hand after updating css-tree, a runner image or TypeScript |
| `lib/code/typescript-{client,completions}.ts`, `lib/code/typescript.worker.ts` | TypeScript's answers after a dot, in a worker |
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
| `components/workspace/FolderPicker.tsx`, `MoveDocumentDialog.tsx`, `lib/folder-picker.ts`, `lib/fuzzy-match.ts` | The shared folder picker (search box over a mini tree, fuzzy search), the Files panel's "Move to…" dialog, and their pure model and matcher |
| `db/` | Database client/schema/migrations |
| `db/index.ts` | Drizzle/Postgres client |
| `db/schema.ts` | Auth, document, permission, collaboration, friend, official docs, uploaded asset, document extension state, user settings, metadata/tag, and public interaction schema |
| `lib/` | Shared helpers |
| `lib/extensions/types.ts` | Shared extension types the SDK re-exports: permissions, state values and visibility, agent action shape and context, slash/command/overlay contribution metadata, settings fields, and the core Live-block spec types |
| `extensions/<name>/` | One folder per extension (Phase 25, `docs/23_EXTENSION_SDK_PLAN.md`): `manifest.ts` (identity, permissions, settings schema, syntax claims, slash/command metadata), optional `render.tsx`/`editor.tsx`/`server.ts`, shared state and tests. `extensions/tasks/` declares the `:::tasks` leaf block, its lazy query renderer, and four agent actions; the Tasks workspace views remain core until the SDK has a panel contribution. Imports only `@/lib/extension-api` (ESLint-enforced) |
| `extensions/manifests.ts`, `registry.client.ts`, `registry.server.ts` | **Generated** by `scripts/generate-extension-registry.mjs` (`npm run ext:registry`, also `predev`/`prebuild`); the only `extensions/` files core may import. `extensions/contract.test.ts` fails when they are stale and checks every extension's manifest/server invariants |
| `lib/extension-api/dates.ts` | SDK subpath `@/lib/extension-api/dates`: day keys and Tasks' natural date grammar (`parseNaturalDate`, with `direction: "past"` for dates that already happened) |
| `lib/extension-api/` | The extension SDK: `defineManifest` (isomorphic) and `defineServer` (typed so action ids and permissions are checked against the manifest at compile time; `define.typetest.ts` guards that) |
| `lib/extension-host/` | Core-owned host. `manifests.ts` is the client-safe view of installed manifests (`installedManifests`, `getExtensionManifest`, `getInstalledExtensionIds`, `getSlashCommandContributions`); `server.ts` (`"server-only"`) adds server modules and agent actions (`serverExtensionEntries`, `listAgentActions`, `findAgentAction`) and asserts the action invariants at load; `syntax.ts` finds which extensions a document's Markdown uses; `loading.ts` picks client modules to load; `blocks.ts` maps claimed directive names to extensions from manifests (parser-free: client hosts import it) and scans installed containers; `plan.ts` splits a Markdown run into parts and keyed occurrences for `MarkdownDocument`; `editor-handle.ts` is the `EditorHandle` and owns `insertBlock`/`insertInline` |
| `app/dev/extensions/`, `components/extensions/playground/` | Development-only extension playground (404 in production): fixtures rendered Live/Read/Public/disabled from in-memory state. Fixtures are read by `lib/extension-host/fixtures.server.ts` |
| `extensions/README.md` | Author guide for extensions: the model, the enforced rules, a walkthrough, testing, and what the SDK does not support yet |
| `components/extensions/ExtensionOverlays.tsx` | Extension overlays: `ExtensionOverlayLayer` (per-extension lazy, isolated layers; editor-module overlay substituted where editable) and `ExtensionOverlaySurface` (wraps a read view's document; no-op without overlays) |
| `components/extensions/ExtensionBlockHost.tsx` | The one component every extension block renders through, in Read mode, on public pages and inside Live widgets: lazy component, Suspense, per-extension error boundary with a source fallback |
| `components/extensions/ExtensionDock.tsx`, `lib/extension-host/dock.ts` | The extension dock slot (`docs/33_KITCHEN_POLISH_PLAN.md` §7 item 4): `ExtensionDock` (re-exported from `@/lib/extension-api/react`) portals one bar to `document.body`, fixed above the phone navigation and the keyboard while its block is on screen; `dock.ts` picks the one dock that shows (`pickDock`: the one being typed in, else the block nearest the middle) and places it (`registerDock`), and sets `--vault-dock-height` and `--vault-dock-room` |
| `lib/viewport-insets.ts` | What covers the bottom of the screen: the keyboard (`visualViewport`), the shell's phone navigation (`observeBottomChrome`, called by `VaultWorkspaceShell`), the dock; published as `--vault-keyboard-inset`, `--vault-bottom-chrome`, `--vault-dock-height`, read by the toast (`.vault-toast`) and the dock, and by extensions through `useViewportInsets` |
| `server/extension-runtime.ts` | `resolveViewerExtensions(userId)` (enabled ids + settings, one query, request-cached) and `resolveDocumentExtensions({ surface, document, canEdit, userId })` → `DocumentExtensions`, the single extension prop every document page passes down. Public/share/guide pages call it with `userId: null` |
| `server/extension-actions.ts` | `runExtensionActionAction`: an extension UI's only server entry point; runs the MCP action dispatcher with `caller: "extension"` |
| `components/extensions/ExtensionLinkHost.tsx`, `lib/extension-host/links.ts` | Wiki-link previews: `resolveLinkPreview` asks render modules' `links.preview` (first non-null wins); the link host renders a read surface's link as a `LinkPreviewCard` or as the plain fallback. Loads the preview's `MarkdownDocument` with `next/dynamic` |
| `lib/markdown/directive-blocks.ts`, `lib/markdown/directives.ts`, `lib/markdown/directive-occurrences.ts` | Core directive grammar for extensions: the one line scanner for leaf and container blocks (fenced-code aware), the shared remark plugins with the inline collector and render plugin (one traversal, so keys always match; unclaimed directives restored as text), and the planner that numbers pieces and keys occurrences |
| `components/extensions/ExtensionDocumentHost.tsx`, `extension-analysis.tsx`, `use-live-contributions.ts` | `ExtensionDocumentProvider` (a document's occurrences, handed to the client once) and `ExtensionInlineHost`; `loadAnalyzed`/`analyzeOnce` (component and `analyze` loaded together, analysis once per document); the editor's lazy loader for `live` contributions |
| `lib/fx/currencies.ts`, `lib/fx/table.ts` | Core FX reference data: ISO 4217 codes/minor units/names, the `FxRateTable` shape and day keys; extensions reach them through `@/lib/extension-api/fx` |
| `lib/mcp/workspace-context.ts`, `lib/mcp/workspace-index.ts` | MCP read-tool backing: one per-call snapshot of every readable document with `folderPath`/`path` and the visible folders; pure search ranking (multi-term AND over title/folder path/body, 1-based hit lines), outlines with line numbers As of 2026-12-06 the search is ranked, not a strict AND: `rankDocuments` matches whole words and word starts (case- and accent-insensitive), weights title > aliases/summary > tags > folder > headings > body, and lists partial matches below full ones with matched and missed terms |
| `lib/mcp/knowledge-base.ts`, `lib/mcp/document-links.ts` | Knowledge-base tools (docs/30), both pure. `buildKnowledgeBaseContext` backs `get_context`: finds the caller's own root `.kb` folder and ranks its notes against a task, showing the best whole or by their first part within a character budget and naming the rest; `renderKnowledgeBaseContext` writes it as text. `buildDocumentLinks` gives `read_document`/`get_outline` their `links` (outbound, backlinks, unresolved), resolving `doc:<id>`, titles and aliases only within the caller's readable snapshot; an ambiguous or unreadable target is unresolved |
| `lib/mcp/read-asset.ts`, `lib/mcp/asset-image.ts` | MCP `read_asset`: parses the id or embed, checks the ban and `getReadableAssetThroughAnyDocument` (`server/assets.ts`) before touching storage, then returns a `sharp`-scaled copy of an image (longest side 1568 px by default, base64 capped near 1 MB, no metadata) or metadata only (docs/15) |
| `patches/`, `scripts/apply-patches.mjs` | Dependency patches applied by `patch-package` on every install (`postinstall`); skipped when dev dependencies are omitted (the collab image). Today: `@codemirror/view`'s gap measurement (docs/35) |
| `lib/snippets/compile.ts`, `live-aliases.ts`, `variables.ts`, `scope.ts`, `cache.ts` | The CSS snippet compiler (sanitize, scope, `:scope` root allowlist, `:theme()` conditions, `info` notes for Read-only rules and unknown variables), the Live class aliases added at serve time, the known variables (kept equal to `tokens.css` by a test), scope substitution, and the compile/serve caches (docs/17, docs/34) |
| `lib/mcp/snippet-tools.ts`, `server/snippet-events.ts` | MCP CSS snippet tools (docs/15 "Snippets"): `get_snippet_guide`, `list_snippets`, `read_snippet`, `create_snippet`, `update_snippet`, `set_document_snippets` over `server/snippets.ts` (no delete); `snippet-events` holds the `styles`/`settings` live notices shared with `server/snippets-actions.ts` |
| `lib/mcp/register.ts`, `lib/mcp/guide-tools.ts`, `lib/mcp/guide.ts` | `registerVaultTools`, the one list of tools the route and tests share; `read_guide` and `get_visual_guide`; serving a shipped guide (whole when short, else its sections, or the ones asked for) |
| `lib/mcp/tool-result.ts`, `lib/mcp/instructions.ts`, `lib/mcp/annotations.ts`, `lib/mcp/inputs.ts` | Shared MCP result helpers (compact `json`, `withBody` for facts plus unescaped text, `image`/`failure`/`runTool`), the `instructions` string sent on connect, what each tool may do to data, shared arguments |
| `lib/mcp/document-ref.ts`, `lib/mcp/markdown-window.ts`, `lib/mcp/extension-actions.ts`, `lib/mcp/schema-signature.ts` | Pure: a document by id, link or exact path; a long text in parts; the action overview and one extension's detail; a JSON Schema as a short type (docs/15 "Answers an agent can afford") |
| `lib/mcp/rate-limits.ts` | MCP per-grant rate limits (docs/15 Phase 4): budgets keyed by `clientId + userId` (120 tool calls/min, of which 30 writes/min and 30 `read_asset` image reads/min), `classifyMcpToolCall` (built-in write tools, `run_extension_action` by the action's `mutates`), and `refuseOverBudgetToolCalls`, which the MCP route runs after `withMcpAuth` to answer an over-budget `tools/call` with a JSON-RPC error (`-32029`, HTTP 200, retry seconds in `data`) |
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
| `lib/embed-auth.ts` | Shared `Authorization: Bearer …` header parsing + `resolveAccessToken` lookup for the Den embed bridge routes (`/api/me`, `/api/embed/**`), mirroring the `verifyToken` pattern in `app/api/mcp/route.ts` |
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
| `scripts/watch-deploy.sh` | Waits for the GitHub Actions deploy of a pushed commit (default `HEAD`) and reports it: exit 0 deployed (health and runner lines), 1 failed (failed step's log tail), 2 no run (docs-only push), 3 result unreadable (GitHub unreachable or the run never finished). The verdict comes from the run's own conclusion, not from `gh run watch`'s exit status. Run in the background after every push (`AGENTS.md` §4) |
| `scripts/dev-watchdog.ps1`, `scripts/dev-stop.ps1`, `scripts/dev-processes.ps1` | Local dev safety on Windows: the watchdog kills this repo's dev node processes above 40 processes or 20 GB; dev-stop ends next dev, collab, Playwright and the watchdog; both match only processes whose command line has the repo path or `collab-server.mjs` (`AGENTS.md` §5) |
| `scripts/restore-db.sh` | Bash Postgres restore script |
| `scripts/restore-db.ps1` | PowerShell Postgres restore script |
| `.env.example` | Committed placeholder environment values |

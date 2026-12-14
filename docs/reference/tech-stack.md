# Tech stack

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §2
> ("Tech Stack Actually Used"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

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
  - TypeScript 5.9 as a runtime dependency (completion after a dot, in a worker; docs/37)
  - Mermaid 12 (diagrams; never imported: copied to `public/vendor/` and run in an isolated frame, docs/36)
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

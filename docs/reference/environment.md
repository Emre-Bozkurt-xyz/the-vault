# Environment variables

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §4
> ("Environment Variables"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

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

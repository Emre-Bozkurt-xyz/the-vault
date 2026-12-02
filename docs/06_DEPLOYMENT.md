# Vault — Deployment Plan

## 1. Deployment Goal

Deploy Vault to:

```txt
https://vault.ems-place.com
```

Using existing infrastructure:

```txt
Cloudflare DNS
DigitalOcean VPS
Caddy on VPS
FRP tunnel to mini-PC
Docker Compose on mini-PC
```

---

## 2. Production Services

MVP:

```txt
web container: vault-web
postgres container: vault-postgres
migrate one-off container: vault-migrate
collab container: vault-collab
```

Deployments are triggered by GitHub Actions on a self-hosted mini-PC runner. The workflow in `.github/workflows/deploy.yml` resets `/opt/apps/vault/repo` to `origin/master` and runs the repo deploy script:

```txt
/opt/apps/vault/repo/scripts/deploy.sh
```

Because the workflow uses `git reset --hard origin/master`, `scripts/deploy.sh` must be committed in this repo. The current script builds `web`, `collab`, and the profile-gated `migrate` image, starts Postgres, waits for Postgres health, runs the Compose `migrate` profile with `--build`, starts `collab` and `web`, then checks `/healthz` and the local collab port. After a successful deploy, it prunes stale Docker images older than 24 hours and build cache older than 7 days. It does not prune volumes.

Important migration caveat:

```txt
The `migrate` service is behind a Compose profile. A plain `docker compose build`
may not rebuild that image, so new migration files can be missing inside the
migrate container even when the server repo is up to date. Use the deploy script
or run the migrate service with `--build`.
```

Later:

```txt
vault-redis
```

---

## 3. Production Docker Compose Shape

Example conceptual compose:

```yaml
services:
  vault-web:
    build: .
    container_name: vault-web
    restart: unless-stopped
    env_file:
      - .env.production
    depends_on:
      - vault-postgres
    ports:
      - "127.0.0.1:18210:3000"

  vault-postgres:
    image: postgres:16
    container_name: vault-postgres
    restart: unless-stopped
    environment:
      POSTGRES_USER: vault
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: vault
    volumes:
      - vault_postgres_data:/var/lib/postgresql/data
    ports:
      - "127.0.0.1:5432:5432"

volumes:
  vault_postgres_data:
```

The real production compose also includes `collab`, built from `Dockerfile.collab`, bound to:

```txt
127.0.0.1:18211 -> container 1234
```

Do not expose Postgres publicly.

---

## 4. Dockerfile Shape

Use Next.js standalone output.

```dockerfile
FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
EXPOSE 3000
CMD ["node", "server.js"]
```

Make sure `next.config.ts` has:

```ts
const nextConfig = {
  output: "standalone",
};
```

---

## 5. Environment Variables

`.env.production` on mini-PC only:

```env
NODE_ENV=production

NEXTAUTH_URL=https://vault.ems-place.com
AUTH_SECRET=<generate strong secret>

GITHUB_CLIENT_ID=<github oauth client id>
GITHUB_CLIENT_SECRET=<github oauth secret>
GOOGLE_CLIENT_ID=<google oauth client id>
GOOGLE_CLIENT_SECRET=<google oauth secret>

POSTGRES_PASSWORD=<strong password>
DATABASE_URL=postgres://vault:<password>@postgres:5432/vault
NEXT_PUBLIC_COLLAB_URL=wss://vault.ems-place.com/collab
COLLAB_PORT=1234

ASSET_STORAGE_DRIVER=r2
R2_BUCKET=vault-assets
R2_ENDPOINT=https://<cloudflare-account-id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=<r2-access-key-id>
R2_SECRET_ACCESS_KEY=<r2-secret-access-key>
ASSET_ROUTE_BASE_PATH=/api/assets
# Per-upload size caps: Admin -> Assets -> Upload limits (not env vars)
ASSET_PRIVATE_CACHE_SECONDS=0
ASSET_PUBLIC_CACHE_SECONDS=3600
# Daily asset cleanup runs automatically in production; set to off to disable.
# ASSET_MAINTENANCE=off

# Den embed bridge (docs/DEN_EMBED_BRIDGE.md). Comma-separated origins allowed
# to frame /embed/...; defaults to https://den.ems-place.com when unset.
EMBED_FRAME_ANCESTORS=https://den.ems-place.com
```

Do not commit `.env.production`.

Commit only:

```txt
.env.example
```

Asset storage notes:

- Uploaded asset storage is planned in `docs/11_ASSET_STORAGE_AND_LIBRARY_PLAN.md`.
- R2 is private byte storage only.
- Keep public `r2.dev` access disabled.
- Do not configure a public custom domain for uploaded assets in v1.
- `R2_ENDPOINT` is the account-level endpoint and must not include the bucket
  name.
- The app will serve assets through permission-checked `/api/assets` routes.

---

## 6. OAuth Production Setup

GitHub callback URL:

```txt
https://vault.ems-place.com/api/auth/callback/github
```

Google callback URL:

```txt
https://vault.ems-place.com/api/auth/callback/google
```

Homepage URL:

```txt
https://vault.ems-place.com
```

Common production bug:

```txt
OAuth works locally but fails in production because NEXTAUTH_URL or callback URL is wrong.
```

Check this first.

---

## 7. FRP Plan

You already use FRP with the VPS as public endpoint and mini-PC as client.

Conceptual flow:

```txt
VPS localhost port 18xxx
  -> FRP
  -> mini-PC localhost/container port 3000
```

Example conceptual `frpc` proxy:

```toml
[[proxies]]
name = "vault-web"
type = "tcp"
localIP = "127.0.0.1"
localPort = 3000
remotePort = 18030
```

Then Caddy on VPS proxies:

```txt
127.0.0.1:18030
```

Adjust ports to your actual FRP config.

---

## 8. Caddy Route

On the VPS Caddyfile:

```caddy
vault.ems-place.com {
    reverse_proxy 127.0.0.1:18030
}
```

If using WebSockets later, Caddy should handle upgrades automatically.

For the collaboration service, route a WebSocket path to the collab FRP/VPS port. Conceptual example:

```caddy
vault.ems-place.com {
    reverse_proxy /collab* 127.0.0.1:18031
    reverse_proxy 127.0.0.1:18030
}
```

Use the actual FRP remote port that maps to mini-PC `127.0.0.1:18211`.

After editing Caddyfile:

```bash
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo systemctl status caddy
```

---

## 9. Cloudflare DNS

Create DNS record:

```txt
Type: A
Name: vault
Content: 174.138.112.215
Proxy: usually on is fine for web HTTPS
```

If OAuth has weird issues, temporarily test with Cloudflare proxy off, then re-enable.

With the proxy on, Cloudflare rejects request bodies over 100 MB (Free/Pro). Vault
never sends large files through it: files over 32 MiB upload from the browser
straight to R2 (see "R2 bucket for large uploads" below).

### R2 bucket for large uploads

Large uploads PUT presigned parts directly to the R2 endpoint, so the bucket needs
a CORS rule for the Vault origin plus a lifecycle rule that aborts abandoned
multipart uploads. With an R2 token that can edit bucket settings
("Admin Read & Write"):

```bash
npm run assets:configure-bucket                 # dry run, prints the rules
npm run assets:configure-bucket -- --apply      # writes them (keeps other rules)
# origin defaults to NEXTAUTH_URL; override with --origin https://vault.ems-place.com
```

Or set them in the dashboard (R2 -> bucket -> Settings):

- CORS: allowed origin `https://vault.ems-place.com`, method `PUT`, allowed header
  `content-type`, expose header `ETag`, max age 3600.
- Object lifecycle: abort incomplete multipart uploads after 2 days.

Without the CORS rule, uploads over 32 MiB fail in the browser ("Check your
connection"); smaller uploads are unaffected.

---

## 10. Production Migrations

Options:

### Manual

SSH into mini-PC or deploy directory:

```bash
docker compose -f docker-compose.production.yml --profile migrate run --rm migrate
```

### Init job

Add a one-off migration command before starting the app.

For MVP, manual is fine.

---

## Running one-off scripts in production (`scripts/*.mjs`)

⚠️ **Do not run these from the host shell.** The `postgres` service publishes no
host port — it is reachable only on the `vault_internal` Compose network — and
`DATABASE_URL` names the host `postgres`, which does not resolve outside Docker.
Running `node scripts/<name>.mjs` on the mini-PC directly fails with:

```txt
Error: getaddrinfo EAI_AGAIN postgres
```

⚠️ **The `vault-web` container cannot run them either.** The `runner` stage copies
only `.next/standalone`, `.next/static`, and `public` — it has no `scripts/`
directory and no full `node_modules`.

⚠️ **`--env-file .env.production` is required**, matching `dc()` in
`scripts/deploy.sh`. Compose interpolates `${POSTGRES_PASSWORD:?…}` in the
compose file from its *own* environment — the `env_file:` directive on a service
only populates that container, it is not used for interpolation. Omitting the
flag fails before anything starts:

```txt
error while interpolating services.postgres.environment.POSTGRES_PASSWORD:
required variable POSTGRES_PASSWORD is missing a value
```

Use the **`migrate` service image** (`target: builder`), which has the whole repo
and full dependencies. `docker compose run` overrides the default command:

```bash
cd /opt/apps/vault/repo
docker compose --env-file .env.production -f docker-compose.production.yml \
  --profile migrate run --rm migrate node scripts/<name>.mjs <args>
```

### Registering a service principal (Den embed bridge)

`services`/`service_tokens` arrive in migration `0020`. **`scripts/deploy.sh`
already runs migrations on every deploy**, so a normal deploy of this revision
is sufficient — only run migrations by hand if you are seeding against a
database that has not been deployed to since `0020` landed.

```bash
cd /opt/apps/vault/repo
docker compose --env-file .env.production -f docker-compose.production.yml \
  --profile migrate run --rm migrate \
  node scripts/seed-service.mjs --slug den --name "Den"
```

The script is idempotent by `--slug`: re-running it will not create a second
service. **The token is printed once and is not recoverable** — only its SHA-256
hash is stored. Copy it straight into the consuming service's secrets.

To rotate later, mint an additional token for the existing service:

```bash
docker compose --env-file .env.production -f docker-compose.production.yml \
  --profile migrate run --rm migrate \
  node scripts/seed-service.mjs --slug den --name "Den" --new-token --label "rotated 2026-07"
```

Revoking a token currently means updating `service_tokens.revoked_at` by hand —
the `/dashboard/admin/services` UI is deferred future work (see
`docs/01_PROGRESS_TRACKER.md` Phase 20).

---

## 11. Health Endpoint

Implement:

```txt
GET /api/health
```

`/healthz` is the lightweight container liveness endpoint. It only proves the Next.js process is responding and is appropriate for Docker healthchecks.

`/api/health` is the deeper readiness endpoint. It checks:

- App alive.
- Database reachable.

Example response:

```json
{
  "ok": true,
  "service": "vault",
  "database": "ok"
}
```

Test:

```bash
curl https://vault.ems-place.com/api/health
```

---

## 12. Backup Script

Create:

```txt
scripts/backup-db.sh
```

Example:

```bash
#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="./backups"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"

mkdir -p "$BACKUP_DIR"

docker compose exec -T vault-postgres pg_dump \
  -U vault \
  -d vault \
  > "$BACKUP_DIR/vault_$TIMESTAMP.sql"

echo "Backup created: $BACKUP_DIR/vault_$TIMESTAMP.sql"
```

Add backup directory to `.gitignore`.

```txt
backups/
```

Later, copy backups to another machine or object storage.

---

## 13. Restore Script

Create:

```txt
scripts/restore-db.sh
```

Example:

```bash
#!/usr/bin/env bash
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Usage: $0 <backup.sql>"
  exit 1
fi

BACKUP_FILE="$1"

cat "$BACKUP_FILE" | docker compose exec -T vault-postgres psql \
  -U vault \
  -d vault
```

---

## 14. Deployment Checklist

| Status | Item |
|---|---|
| [x] | Production Dockerfile added |
| [x] | Production compose works locally |
| [x] | `.env.production` created on mini-PC |
| [x] | Postgres volume persists |
| [x] | Migrations run |
| [x] | FRP proxy configured |
| [x] | Caddy route configured |
| [x] | Cloudflare DNS configured |
| [x] | GitHub OAuth production callback configured |
| [ ] | Google OAuth production callback configured |
| [x] | `https://vault.ems-place.com` loads |
| [x] | Login works |
| [x] | Document create/edit works |
| [x] | Restart containers and verify data persists |
| [x] | Backup script works |
| [x] | Health endpoint works |
| [ ] | Collab WebSocket route works |
| [ ] | Two-user live editing works |
| [ ] | R2 CORS + lifecycle rules applied (`npm run assets:configure-bucket -- --apply`) |

---

## 15. Common Failure Modes

### Everything on the mini-PC is down except Portainer and cloudflared

Docker itself restarted (on 2026-12-02 `dockerd` 29.2.0 segfaulted inside
BuildKit while a deploy built the images) and brought back only containers
whose restart policy is `always`. Vault's services use `restart: always` since
then (`docker-compose.production.yml`), and the other stacks on the box were
switched with `docker update --restart always` (their own compose files still
say `unless-stopped`, so a recreate from those repos reverts it). To recover by
hand: `docker ps -a`, then `docker start` the databases first, then the apps.
`journalctl -u docker` around the time shows why the daemon restarted.

### App loads but login fails

Check:

```txt
NEXTAUTH_URL
AUTH_SECRET
GitHub callback URL
Google callback URL
Cloudflare HTTPS mode
```

### Caddy gives 502

Check:

```txt
FRP tunnel up?
remotePort correct?
mini-PC container running?
Caddy reverse_proxy port correct?
```

### Database connection fails

Check:

```txt
DATABASE_URL host should be vault-postgres inside Docker network
Postgres password matches
Database initialized
Migrations ran
```

### Data disappears after restart

Check:

```txt
Postgres volume configured
Not using ephemeral container filesystem
```

### Public route works but private route leaks

Check:

```txt
Permission helper called in server component/action
No client-side only filtering
No direct public API returning private docs
```

# Deployment

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §14
> ("Deployment Knowledge"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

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

## Dependency patches (2026-12-11)

`package.json`'s `postinstall` runs `scripts/apply-patches.mjs`, which applies
`patches/*.patch` with `patch-package --error-on-fail`. The web `Dockerfile`'s
`deps` stage copies `patches/` and the script before `npm ci`, so the built
client carries the patched `@codemirror/view`; `Dockerfile.collab` copies only
the script, which skips because `--omit=dev` leaves out `patch-package`. A
patch that no longer applies (for example after a `@codemirror/view` upgrade)
fails `npm ci` and so the deploy, leaving the previous version serving.
`patches/**` is in `deploy.yml`'s trigger paths.

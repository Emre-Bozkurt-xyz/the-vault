# Auth

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §6
> ("Auth Implementation"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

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
- MCP and bans (2026-12-11): banning a user (`banUserAction`) revokes all their MCP tokens and deletes their pending authorization codes (`revokeAllMcpAccessForUser` in `server/mcp-connections.ts`), so connected apps stop at their next call and must be connected again after the ban ends. Independently, `resolveAccessToken` and `rotateRefreshToken` (`lib/mcp/oauth.ts`) refuse a token whose user has an active ban (the SQL form of `isUserBanActive`), and the `authorization_code` exchange refuses a user banned since consent (`isUserActiveById`). Tested in `server/mcp-connections.integration.test.ts`.
```

Manual auth tests performed:

| Test | Result | Date |
|---|---|---|
| Logged-out `/dashboard` redirects to `/login` | Passed | 2026-05-26 |
| `/login` renders | Passed | 2026-05-26 |
| `/api/auth/session` returns `null` when logged out | Passed | 2026-05-26 |
| Auth tables exist after migration | Passed | 2026-05-26 |
| Dev login creates normal database session | Pending manual browser check | 2026-05-31 |

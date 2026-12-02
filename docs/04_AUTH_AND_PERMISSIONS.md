# Vault — Auth and Permissions Plan

## 1. Auth Goal

The MVP should support OAuth login and protected document access.

Current OAuth providers:

```txt
GitHub OAuth
Google OAuth
```

Add later:

```txt
Email magic links
Passkeys
```

---

## 2. Auth.js Setup

Use Auth.js/NextAuth with the Next.js App Router.

Recommended files:

```txt
lib/auth.ts
app/api/auth/[...nextauth]/route.ts
middleware.ts
```

Basic responsibilities:

```txt
lib/auth.ts
  - providers
  - adapter
  - callbacks
  - session shape

middleware.ts
  - protect dashboard and docs routes, if desired
```

---

## 3. Required Environment Variables

```env
NEXTAUTH_URL=http://localhost:3000
AUTH_SECRET=

GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

DATABASE_URL=postgres://vault:vault@localhost:5432/vault
```

Production:

```env
NEXTAUTH_URL=https://vault.ems-place.com
AUTH_SECRET=<strong secret>
GITHUB_CLIENT_ID=<prod github oauth app id>
GITHUB_CLIENT_SECRET=<prod github oauth app secret>
GOOGLE_CLIENT_ID=<prod google oauth client id>
GOOGLE_CLIENT_SECRET=<prod google oauth client secret>
DATABASE_URL=postgres://...
```

Use a different OAuth app or at least separate callback URLs for production.

Local development can also use the dev-only login buttons on `/login`. Those
buttons are disabled in production and create normal database-backed Auth.js
sessions for local test users, avoiding GitHub OAuth callback churn while still
exercising the real permission model.

---

## 4. OAuth Callback URLs

Local:

```txt
http://localhost:3000/api/auth/callback/github
http://localhost:3000/api/auth/callback/google
```

Production:

```txt
https://vault.ems-place.com/api/auth/callback/github
https://vault.ems-place.com/api/auth/callback/google
```

Provider-account linking is currently conservative. Users can sign in with
GitHub or Google, but a separately created OAuth account with the same email is
not automatically merged unless Auth.js safely links it through an existing
authenticated flow.

Current connected-account flow:

```txt
Sign in with original provider
  |
Open /dashboard/settings
  |
Authentication section
  |
Connect missing OAuth provider
  |
Auth.js links the provider account to the current users.id
```

Do not enable global `allowDangerousEmailAccountLinking` without a specific
security review. The settings-page linking flow is safer because the user has
already proven control of the existing Vault session.

The login page links to `/terms` and `/privacy`, states that signing in means
accepting the Terms and Conditions, and points users to the Privacy Policy.
Legal content is repo-backed Markdown at `content/legal/terms.md` and
`content/legal/privacy.md`.

---

## 5. Session Shape

Make sure the session exposes:

```ts
session.user.id
session.user.email
session.user.name
session.user.image
```

The server needs `user.id` for permission checks.

---

## 6. Route Protection

Protected routes:

```txt
/dashboard
/dashboard/*
/docs/[docId]
/settings
```

Public routes:

```txt
/
/login
/terms
/privacy
/docs
/docs/guides/*
/public/*
/api/health
/api/auth/*
```

Important:

Do not rely only on middleware. Every server action that touches documents must check permissions.

Ban enforcement:

```txt
server/authz.ts
  requireActiveUser()
    - requires an authenticated database user
    - blocks active bans by redirecting to /banned

  requireAdmin()
    - requires an active user
    - requires users.role = 'admin'
```

Server actions that mutate documents, friends, profiles, admin state, or official
docs should use `requireActiveUser()` or `requireAdmin()` rather than reading
only the Auth.js session. This makes role/ban changes take effect without
waiting for session refresh.

---

## 7. Permission Roles

```txt
owner
editor
viewer
```

### Owner

Can:

- Read document.
- Edit document.
- Delete/archive document.
- Share document.
- Remove collaborators.
- Change collaborator roles.
- Publish/unpublish.

### Editor

Can:

- Read document.
- Edit content.
- Edit title.

Cannot:

- Delete document.
- Share document.
- Publish document.
- Change permissions.

### Viewer

Can:

- Read document.

Cannot:

- Edit.
- Share.
- Delete.
- Publish.

---

## 8. Account Roles and Moderation

Vault account roles:

```txt
user
admin
```

Admin accounts can access:

```txt
/dashboard/admin
/dashboard/admin/docs
/dashboard/admin/docs/[docId]
```

Current admin capabilities:

- List all users.
- Search users by nickname, username, or email.
- Promote/demote users between `user` and `admin`.
- Ban users for 1 day, 7 days, 30 days, or forever.
- Store a ban reason shown on `/banned`.
- Remove bans.
- Manage official documentation pages.

Guardrails:

- Admin checks query `users.role` from the database.
- Admins cannot ban themselves.
- Admins cannot demote their own account.
- User relationships, document ownership, permissions, and collaboration state
  use stable `users.id`, so username/nickname changes do not affect access.

---

## 9. Permission Helper Functions

Recommended file:

```txt
lib/permissions.ts
```

Functions:

```ts
getDocumentAccess(userId: string, documentId: string)

canReadDocument(userId: string | null, documentId: string)
canEditDocument(userId: string, documentId: string)
canShareDocument(userId: string, documentId: string)
canDeleteDocument(userId: string, documentId: string)
canPublishDocument(userId: string, documentId: string)
```

Return shape:

```ts
type DocumentAccess = {
  canRead: boolean;
  canEdit: boolean;
  canShare: boolean;
  canDelete: boolean;
  role: "owner" | "editor" | "viewer" | null;
};
```

---

## 9. Authorization Pattern

Every document action should look conceptually like this:

```ts
export async function updateDocument(documentId: string, input: UpdateDocumentInput) {
  const session = await auth();

  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const allowed = await canEditDocument(session.user.id, documentId);

  if (!allowed) {
    throw new Error("Forbidden");
  }

  // Validate input
  // Update database
}
```

---

## 10. Private Document Behavior

For private docs, prefer:

```txt
404 Not Found
```

instead of:

```txt
403 Forbidden
```

Reason:

A 403 confirms the document exists. A 404 leaks less.

For app UI, it is okay to show a friendly "You do not have access" page, but the server-side default should be conservative.

---

## 11. Public Document Behavior

For `/public/:slug`:

Allowed if:

```txt
document.visibility = public
document.deleted_at IS NULL
document.public_slug = slug
```

No auth required.

Public route should not expose:

- Collaborators.
- Owner email.
- Internal document ID, unless intentionally included.
- Permission rows.

---

## 12. Sharing Flow

### Share with existing user

```txt
Owner opens share modal
  |
Search user by email/username
  |
Select role viewer/editor
  |
Server checks owner permission
  |
Insert or update document_permissions row
```

### Share with friend

Same as above, but user picker defaults to friend list.

For MVP:

- Allow sharing with any registered user.
- Prefer showing friends first.

### Share by link

Document owners can enable one active copyable share link per document.

```txt
Owner opens share modal
  |
Chooses link mode
  |
Server checks owner permission
  |
Create or reuse the document's share-link row
  |
Update that row's enabled/scope/role settings
```

Supported link modes:

| Mode | Signed-out access | Signed-in Vault member access |
|---|---|---|
| Off | None | None |
| Anyone with link can view | Viewer | Viewer |
| Vault members with link can view | None | Viewer |
| Vault members with link can edit | Viewer only | Editor while using the link |

Important:

- Link access is dynamic. It does not create a `document_permissions` row.
- The URL is persistent per document. Changing the mode changes what the same
  URL grants; disabling it removes future access until it is re-enabled.
- Edit links require a signed-in user for editing. Signed-out visitors can only
  view the document through an edit-enabled link.
- Publicly viewable share links emit document OpenGraph/Twitter metadata and a
  generated preview image. Sign-in-only links keep generic metadata so private
  titles/snippets do not leak.
- Link access does not grant share, delete, or publish permissions.
- Link-edit sessions are intentionally separate from durable collaborator
  access. Permanent collaborators should still be added through the people
  sharing form.
- Signed-in members using an active members-editor link may join the normal
  Yjs collaboration room while the link remains enabled. The collaboration
  server re-checks the share link at websocket connection time, so disabled,
  expired, viewer-only, or anonymous links do not grant collaborative editing.

---

## 13. Friend Request Security

Rules:

- User cannot friend themselves.
- User cannot send duplicate pending request.
- If friendship already exists, do not create request.
- Only recipient can accept/reject.
- Accepting creates normalized friendship row.
- Rejecting does not create friendship row.

---

## 14. Public Publish Security

Only owner can publish.

Publishing should:

```txt
Set visibility = public
Generate public_slug if missing
```

Unpublishing should:

```txt
Set visibility = private
Keep public_slug reserved
```

Keeping the slug reserved avoids old links being immediately reused by another document.

---

## 14.5 Code Execution

Running code is the one capability where **editing a document is not enough**.
An admin grants it per user from Admin → Users (`setCodeExecutionAction` in
`server/admin.ts`); the grant is re-read on every code request, so revoking it
takes effect immediately. Users without it never see Run, Input, or runner-backed
Format — capabilities report nothing runnable for them.
See `docs/22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` §7 and `code_jobs` in
`03_DATA_MODEL.md`.

Two populations call the `/api/code/*` routes, and neither can stand in for the
other:

```txt
Users   -> session cookie      /api/code/capabilities, /jobs, /jobs/[id], /jobs/[id]/cancel
Runners -> bearer token only   /api/code/worker/claim, /worker/jobs/[id]/{heartbeat,complete}
```

To submit a job a user must pass, in order:

```txt
CODE_EXECUTION_ENABLED=true          deployment switch; off means the route 404s
same-origin request                  Sec-Fetch-Site, else Origin; neither -> refused
signed in and not banned             ban re-read from the database on every request
rate limit                           20 submissions per minute
valid input                          catalog language, size bounds, well-formed request id
users.code_execution_allowed        per-user grant set by an admin; default off
getDocumentAccess(...).canEdit       inaccessible -> 404, never 403
```

Reading or cancelling a job requires being its submitter **and** still having
`canEdit` on its document **and** not being banned. Every failure is a 404, so a
response never confirms that someone else's job id exists. A ban or a revoked
share takes effect on the next poll, not when the session expires.

The runner authenticates with `CODE_RUNNER_TOKEN`, compared in constant time; a
token under 32 characters is refused outright so a placeholder cannot ship.
**Worker routes never read a cookie**, so a signed-in user's browser cannot
claim a job or post a forged result whatever it sends. A runner can only
heartbeat or complete a job whose current `attempt_id` it holds.

Execution results are private to the submitting user and expire after 24 hours.
They never enter Markdown, collaboration, public pages, or MCP.

---

## 14.6 Desktop App Sign-in

The Windows desktop app (`docs/27_DESKTOP_APP_PLAN.md`) signs in through the
**system browser**, never inside its webview: Google refuses OAuth in embedded
webviews, and one path for both providers is simpler. The browser, where the
user is (or becomes) signed in normally, approves; the app receives a one-time
code through a `vault://` deep link and swaps it for an ordinary Auth.js
database session. The design is the OAuth authorization-code flow with PKCE
(RFC 7636, S256) between the shell and Vault.

```txt
shell (sign_in_start)
  verifier = base64url(32 random bytes)  (43 chars, never leaves the shell)
  state    = base64url(32 random bytes)
  challenge = base64url(SHA-256(verifier))
  opens {origin}/desktop/connect?challenge=…&state=…&scheme=vault|vault-dev

browser  /desktop/connect                    app/desktop/connect/page.tsx
  invalid params        -> "This link isn't valid", nothing echoed
  signed out            -> /login?callbackUrl=/desktop/connect?… (rebuilt from the
                           validated params), then back here
  banned                -> /banned (requireActiveUser)
  signed in             -> "Sign in to the Vault desktop app as <name (email)>?"
                           [Cancel] [Continue]
  Continue              -> server action approveDesktopSignInAction
                           (app/desktop/connect/actions.ts): requireActiveUser,
                           re-validates params, rate limit 10 / 10 min per user,
                           mints the code, returns the deep link; the client sets
                           window.location.href = {scheme}://auth?code=…&state=…
                           and shows "Open Vault" (same link) as a fallback

shell    checks state, then navigates its webview to
         {origin}/api/desktop/session?code=…&verifier=…

server   GET /api/desktop/session                 app/api/desktop/session/route.ts
  rate limit 30 / 10 min per client IP
  Sec-Fetch-Site: none + Sec-Fetch-Mode: navigate + Sec-Fetch-Dest: document,
    all present and exact (isBrowserInitiatedNavigation, lib/desktop/login-code.ts)
  exchangeDesktopLoginCode (server/desktop-auth.ts):
    signature + expiry -> PKCE S256(verifier) == challenge
    -> the request's existing session cookie, if it is a live session of a
       different user: fail (no account swap)
    -> insert jti into desktop_login_code_uses (on conflict: replay, fail)
    -> user exists and isUserBanActive() is false
    -> sessions row: randomUUID() token, expires now + 30 days (Auth.js defaults)
  success -> Set-Cookie {authjs|__Secure-authjs}.session-token; 303 /workspace
  failure -> 303 /login?error=desktop, no cookie, no detail
  always   Cache-Control: no-store, Referrer-Policy: no-referrer
```

**The code** (`lib/desktop/login-code.ts`) is `v1.<payload>.<sig>`, the same
HMAC-SHA256-off-`AUTH_SECRET` shape as the embed boot token, with the HMAC input
prefixed by a purpose label (`vault.desktop-login-code.`) so it can never verify
as another token signed with that secret. Payload: `{ jti, userId, challenge,
expiresAt }`, TTL at most 60 s. Verification checks the format strictly (length
cap, character set, exact payload keys, UUIDs, 43-char challenge) before and
after the constant-time signature compare. PKCE is compared in constant time
too.

**The session cookie** is the one Auth.js reads for this deployment, chosen as
next-auth chooses it (`authSessionCookie` in `server/desktop-auth.ts`):
`AUTH_URL`/`NEXTAUTH_URL` decides the protocol when set, else
`x-forwarded-proto` (default https). Over https it is
`__Secure-authjs.session-token` with `Secure`; over http
`authjs.session-token`. Always `HttpOnly`, `SameSite=Lax`, `Path=/`, `Expires`
equal to the session row's expiry. Signing out in the app is an ordinary
Auth.js sign-out of that one session.

**Threat model.**

| Threat | Answer |
|---|---|
| Another program registers `vault://` and intercepts the deep link | The code is useless without the verifier, which never leaves the shell (PKCE). PKCE is checked *before* the code is spent, so an interceptor cannot burn it for the real shell |
| Replay of a code (history, logs, a second exchange) | The `jti` is inserted into `desktop_login_code_uses` atomically; a second redemption conflicts and fails, concurrent ones included. Codes expire within 60 s |
| A malicious page sends the browser to a hostile scheme | `scheme` is allow-listed: `vault` always, `vault-dev` only when `NODE_ENV !== "production"`. Anything else is the error state and is never put into a URL |
| Cross-site request triggering the mint | The mint is a server action (POST with Next's origin check), not a GET; the page itself mints nothing |
| Open redirect through the login return URL | `/login` accepts only same-origin paths: a single leading `/`, no `//`, no backslash, no control characters (`app/login/callback-url.ts`) |
| The code leaking through http(s) | The code exists only in the server action's response, client memory, the fallback link's `href` and the custom-scheme navigation. It is never in an http(s) URL of the browser, its history, or a server log; the exchange URL is the shell's own navigation, answered with `no-store` and `no-referrer` |
| Information leak between failure modes | Every exchange failure (malformed, forged, expired, replayed, wrong verifier, wrong `Sec-Fetch-*`, another user's session, unknown or banned user, rate limit, DB error) is the same 303 to `/login?error=desktop`. Nothing about the inputs is logged |
| A banned user | Refused at consent (`requireActiveUser`), re-checked at mint and at exchange |
| **Login CSRF**: an attacker mints a code for *their own* account with their own verifier and lures the victim to the exchange URL within 60 s (a redirect from another site, or a link in a shared Vault document, which is same-origin). PKCE does not help: the attacker holds both halves. Without a defence the victim's browser or app would be silently signed in as the attacker, replacing the victim's session, and the victim might write private notes into the attacker's account | Two checks, both before the code is spent and both the same generic failure. (1) Only a browser-initiated top-level navigation may redeem: `Sec-Fetch-Site: none`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, all present and exact. The shell's native webview navigation reports `none` (checked: Chromium sends exactly these three values for a navigation it starts itself); a link click in a Vault document is `same-origin`, a lure from another site `cross-site`, a fetch or subresource is not `navigate`/`document`, and a client without the headers is refused. Pages cannot set `Sec-Fetch-*` (forbidden headers). (2) A request that already carries a live Auth.js session of a *different* user is refused rather than switched; the same user, or a stale or unknown token, proceeds |
| Consent phishing: someone sends the victim a `/desktop/connect` link | The deep link lands on the victim's own computer, where the shell rejects a `state` it did not create; the attacker never sees the code. The consent text says the request must come from the Vault app on this computer |

**Why a GET exchange is acceptable.** The shell can only navigate its webview,
and a navigation is what lets the response set the cookie in the webview's own
cookie store. A GET is a plain link, though, so on its own it would allow login
CSRF with an attacker's own code and verifier (threat table above); the
`Sec-Fetch-*` rule and the different-user check are what make it safe. It is
also rate-limited, `no-store`, `no-referrer`, and a second identical request
fails.

**The `VaultDesktop` User-Agent** only switches the login page's controls (one
**Sign in with your browser** button calling `desktopSignInStart()` from
`lib/desktop/sign-in.ts`, plus dev login outside production). It authorizes
nothing: the connect page, the mint and the exchange never read it, and a
browser sending it just sees a button that does nothing outside the shell.

Tests: `lib/desktop/login-code.test.ts` (format, signature, expiry, PKCE,
the `Sec-Fetch-*` rule),
`server/desktop-auth.test.ts` (cookie choice),
`server/desktop-auth.integration.test.ts` (real Postgres: success, replay,
concurrent double redemption, expired, wrong verifier, tampered, banned,
unknown user, another user's live session refused without spending the code,
same user's session and stale tokens proceed, pruning),
`e2e/desktop-sign-in.spec.ts` (consent, exchange, cookie, replay, wrong
verifier, missing / `same-origin` / `cross-site` / fetch / iframe `Sec-Fetch-*`
refused without spending the code, another user's session refused with no
account swap, redemption through a real Chromium navigation, bad scheme, login
return URL, desktop login page).

---

## 15. MVP Auth/Permission Tests

Manual tests:

| Test | Expected |
|---|---|
| Logged-out user visits `/dashboard` | Redirect to login |
| Logged-out user visits private `/docs/:id` | Redirect or 404 |
| User B visits User A private doc | 404/access denied |
| User A shares doc with User B as viewer | User B can view |
| Viewer tries to edit | Blocked |
| User A changes User B to editor | User B can edit |
| User A removes User B | User B loses access |
| Public doc accessed logged out | Works |
| Private doc public slug route | 404 |

---

## 16. Security Checklist

| Status | Item |
|---|---|
| [x] | Auth secret set in production |
| [x] | OAuth callback URL is correct |
| [x] | Session includes user ID |
| [x] | Server actions check auth |
| [x] | Server actions check role |
| [x] | Private docs do not leak |
| [x] | Public route only renders public docs |
| [x] | Share action owner-only |
| [x] | Publish action owner-only |
| [x] | Email addresses not exposed publicly |

# 28 — Collaboration hardening

> **State, 2026-12-06:** Done. No open steps. Status text elsewhere in this
> plan is older.

Status: implemented 2026-12-02 (desktop part ships with desktop 0.1.5). Owner asks: removed access must cut a live
session off immediately; nothing should go wrong in a long-running session;
a user should only show as present on a document while Vault is actually in
front of them (not hidden in the tray, minimized, or a background tab).

## 1. What was true before

- `scripts/collab-server.mjs` checks access **only in `onAuthenticate`**, i.e.
  when a socket connects. A member removed, a share link disabled, a folder
  permission dropped, a group membership removed, a document or folder deleted,
  or a user banned keeps editing over the open socket until it reconnects.
- `onAuthenticate` does not check bans at all: a banned user's collab token
  (4 h TTL, issued before the ban) still connects.
- Presence (Yjs awareness) is set once when the editor mounts and stays until
  the editor unmounts. The desktop app hides to the tray with the page still
  mounted, so the user shows on the document indefinitely.
- A failed `onStoreDocument` (database down) keeps the document in memory
  (Hocuspocus 4.1 behavior) but nothing retries the save until the next edit.

## 2. Design

### 2.1 One access rule, re-checked during the session
- `scripts/collab-access.mjs`: `checkEditAccess(sql, { documentId, userId, shareLinkId })`
  returns `"ok"` or a reason (`"deleted"`, `"banned"`, `"forbidden"`). Same
  editor rule as before (owner, editor/owner permission, members editor share
  link, folder-inherited editor, owning-group member) plus: the user exists and
  is not under an active ban. Used by `onAuthenticate` and by re-checks.
- **Immediate**: the web app sends `pg_notify('vault_collab_access', json)` in
  the same transaction as any change that can remove access:
  `{"d": documentId}` (share link changes, document delete, member removal on
  that document) or `{"u": userId}` (folder permission removal, group member
  removal, ban). The collab server `LISTEN`s and re-checks the matching open
  connections only. Helper: `server/collab-access-events.ts`.
- **Backstop**: every 2 minutes the server re-checks every open connection
  (covers share-link expiry by time, anything a future code path forgets to
  notify). Cheap: one query per connection, a handful of connections.
- A connection that fails is closed with reason `access-revoked:<reason>`.
  On reconnect `onAuthenticate` refuses with the same reason.

### 2.2 Client: stop cleanly when access is gone
- `MarkdownEditor` treats an authentication failure whose reason starts with
  `access-revoked` as final: no retries, the editor turns read-only, and a
  banner says edit access was removed (reload to see the current version).
  Other failures keep today's retry-then-disconnected behavior.

### 2.3 Presence follows the window
- When the page has been hidden (tray, minimized, background tab) for 30 s the
  editor clears its awareness state, so others stop seeing it; after 5 min
  hidden it also disconnects the socket if it has no unsynced changes. Becoming
  visible reconnects and restores presence at once.
- The desktop shell makes sure a hidden window really reports `hidden`
  (WebView2 controller visibility follows show/hide), which also stops the
  page's timers from running in the tray.

### 2.4 Long-session robustness
- A failed store is retried with backoff (up to a few minutes) while the
  document stays loaded, and logged; a later successful store clears it.
- The access LISTEN connection reconnects if Postgres restarts (postgres.js does
  this; the server re-checks everything once after a reconnect).

## 3. Verification
- `scripts/collab-access.mjs` against real Postgres: every grant path and every
  revoke path, bans, deleted documents/folders, expired share links.
- Browser: two signed-in users on one document; removing the second user's
  access turns their editor read-only within a second or two; their later
  typing never reaches the owner. Presence disappears after the hidden grace
  period and returns on focus.

## 4. Findings while building it

- **Hocuspocus 4.1 drops awareness removals sent by a client.** The server
  rebuilds every incoming awareness update from a scratch `Awareness`, which
  keeps only clients that have a state, so `setLocalState(null)` never reaches
  the others; they drop the client only after their own 30 s staleness timeout.
  A hidden page therefore publishes `{ away: true }` (no `user`) instead, which
  is relayed at once and which the presence list and remote cursors ignore.
  Removals the server makes itself (a socket closing) are broadcast normally.
- **WebView2 never reports `hidden` on its own** in the desktop shell: hidden to
  the tray or minimized, `document.visibilityState` stayed `visible`. The shell
  now sets the controller's visibility on hide/show and minimize/restore
  (`window_controls::sync_page_visibility`); checked against a probe page.
- **A store for a document deleted while open** failed on a foreign key in
  `syncDocumentMetadata` (pre-existing). The store now stops when the document
  is no longer live, and the new retry skips data/constraint errors (SQLSTATE
  classes 22 and 23), retrying only outages.
- **The collab image copied only `collab-server.mjs`**; `Dockerfile.collab` now
  copies `collab-access.mjs` too (the first deploy would have crashed otherwise).

## 5. Verified
- `server/collab-access.integration.test.ts` (6, real Postgres): owner, member
  editor and downgrade/removal, members editor share link and expiry/disable,
  folder-inherited through an ancestor and moving out / deleting the folder,
  owning-group membership and leaving, deleted document, active and expired ban.
- `lib/collab-access.test.ts` (5): reason parsing, names shared with the server,
  notice payloads and which connections they select.
- `e2e/collab-access.spec.ts` (2, two real users): removal ends the live session
  (read-only + notice, gone from presence, later typing never arrives); a hidden
  page leaves presence within the grace period and returns when visible.

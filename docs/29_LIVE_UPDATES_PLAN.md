# 29 — Live updates: one event bus, query cache, granular refetch

> **State, 2026-12-06:** Done. No open steps. Status text elsewhere in this
> plan is older.

Status: steps 1-5 implemented 2026-12-05; browser check and follow-ups (§5) left. Owner ask: the workspace should load in a
more dynamic way and hear about changes (file browser, asset library and
panels, gallery, "all that sort of stuff") through one clean, centralised
pub/sub path instead of per-feature plumbing.

## 1. What was true before

- **Tasks were already live**, through a one-off pipe: `pg_notify('vault_tasks_changed', {o, d})`
  from the collab server and task writes → one `LISTEN` per web process
  (`server/task-events.ts`) → SSE `GET /api/tasks/events` →
  `lib/tasks/live-events.ts` (burst coalescing, hidden-tab deferral, resync
  after reconnect) → the `vault:tasks-changed` window event.
- **Everything else was tab-local.** Three window-event buses
  (`dispatchAssetsChanged`, `dispatchWorkspaceDocumentChanged`/`Removed`,
  `dispatchTasksChanged`) only reach the tab that made the change. Another
  tab, a collaborator, the MCP connector or an extension action changing
  something was invisible until a reload.
- **The file tree was a server snapshot.** `getWorkspaceData()` (about ten
  queries) runs in the workspace layout; mutations refreshed it with
  `router.refresh()`, which re-renders the layout and page.
- `WorkspaceChrome` kept the tree as relationship lists (`owned`, `shared`,
  `published`, `archived`); a document moving between them (shared,
  unshared, published) had to be patched into every list by hand.

## 2. Design

```
write (server action / API route / MCP / extension action / collab store)
  └─ publishLiveEvent({ topic, ids?, users? })      server/live-events.ts
       └─ pg_notify('vault_events', {t, i?, u?, all?})   delivered on commit
            └─ one LISTEN per web process: audience = u ∪ resolve(t, i), ∩ connected users
                 └─ GET /api/events (SSE, one per tab)          app/api/events/route.ts
                      └─ client bus (lib/live/bus.ts): coalesce, defer while hidden, resync on reconnect
                           ├─ local writes publish to the same bus (publishLocalLiveEvent)
                           └─ bindings (lib/live/bindings): invalidate / patch TanStack Query caches
```

### 2.1 Principles

1. **Events carry ids, never data.** A notice says "topic X changed, ids …".
   Clients refetch through the ordinary permission-checked endpoints. The bus
   can never become a way around authorization, payloads stay far below
   `pg_notify`'s 8000-byte limit, and a lost notice only costs staleness.
2. **The server stays authoritative; clients predict.** Local writes still
   patch caches optimistically (as today); the server notice then confirms or
   corrects through a refetch. In game terms: dirty flags plus reconciliation,
   not delta replication. No replay log, sequence numbers or per-client
   baselines; after a reconnect the client resyncs every live topic once.
3. **Granular by default, whole as the fallback.** A notice with ids makes a
   view fetch just those items (`GET /api/workspace/items?docs=…&folders=…`):
   an item that comes back is upserted, an item that does not is removed
   (deleted, binned, access lost: the permission check decides). A notice
   without ids, a reconnect, or a large batch refetches the whole view.
4. **Audience is a superset, resolved where it is consumed.** Publishers do
   not compute recipients for the common case: the listener resolves the
   audience per topic from the ids (`server/live-audience.ts`) and intersects
   it with the users connected to that process, so no query runs when nobody
   relevant is listening. Notifying too many users is harmless (they refetch
   and get nothing new); notifying too few is the bug to avoid.
5. **Revocation names its victims.** The resolver runs after commit, so it
   sees the post-change world. Any write that can take visibility away
   (unshare, member removed, document moved out of a shared folder, folder
   deleted/moved, Bin) must pass the users who lose it in `users`, computed
   before the write (`documentAudience` / `folderAudience`).

### 2.2 Wire format

Channel `vault_events`, JSON payload:

| Field | Meaning |
|---|---|
| `t` | Topic (`LiveTopic`): `docs`, `folders`, `assets`, `tasks`, `friends`, `settings`, `public`, `styles` |
| `i` | Optional ids within the topic. Absent = "anything in the topic changed" |
| `u` | Optional explicit recipients (user ids), added to the resolved audience |
| `all` | Optional `true`: every connected user (public data only: gallery) |

Format and limits live in `lib/live/wire.ts`. An over-long event is split:
the ids into chunks of 100 (each resolved on its own) and the explicit users
into chunks carrying no ids, which those users read as "the whole topic
changed" (correct, a little more refetching). SSE frames are `event: live`,
`data: {"t", "i"?}`; `u` never reaches a browser.

### 2.3 Topics, resolvers and consumers

| Topic | Ids | Resolver (audience from ids) | Client consumers |
|---|---|---|---|
| `docs` | document ids | owner, direct collaborators, owners and permission holders of every ancestor folder, owning-group members | file tree, search panel, new tab recents, tab titles/icons/paths |
| `folders` | folder ids | owners and permission holders of the folder's ancestor chain and its subtree | file tree, folder paths |
| `assets` | asset ids (optional) | asset owners | assets panel, `/assets` library, gallery asset cards |
| `tasks` | document ids | document owners (personal scope, as before) | every task surface via `vault:tasks-changed` |
| `friends` | none | explicit `u` (both sides of the request) | friends page, share dialogs' friend pickers |
| `settings` | the setting that changed (`namespace/key`, `extensions/<id>`, `snippets`) | explicit `u` (the user) | other tabs re-read preferences; the file tree only for `workspace/pinned` and `files-assets/defaults` |
| `public` | document or asset ids | `all` | gallery panel, `/gallery`, search panel public group |
| `styles` | document ids | as `docs` | an open document page re-renders with its attached snippet CSS |

### 2.4 Client query layer (TanStack Query v5)

- `components/live/LiveProvider.tsx`: one `QueryClient` per tab, mounted in
  `app/(workspace)/layout.tsx` around the workspace chrome; connects the SSE
  stream (`connectLiveEvents`, `lib/live/bus.ts`) and installs the topic
  bindings (`lib/live/bindings.ts`, one module per area in `lib/live/bindings/`).
- Query keys live in `lib/live/query-keys.ts` (`liveKeys.workspaceTree()`,
  `liveKeys.assets.*`, …) so bindings and views agree.
- `subscribeLiveTopic(topic, (ids | null) => …)` is the one subscription
  primitive; `null` means "resync the whole topic".
- Hidden panels: inactive queries are only marked stale and refetch when shown
  (TanStack's `refetchType: "active"`), replacing hand-rolled visible-refresh.
- Server-rendered first paint stays: the layout still renders the initial
  tree, which seeds the cache (`initialData`), so there is no loading flash.

### 2.5 Workspace tree model

The tree cache is normalized: `docs: Record<id, WorkspaceTreeDocument>` and
`folders`/`sharedFolders` records, each document carrying `role`, `ownerId`,
`folderId`, `section` (`owned`, `foreign` = someone else's in my folder,
`shared`, `archived`). `owned`/`shared`/`published`/`archived` lists, folder
paths and icons are derived with memoized selectors. Upsert and remove are a
single record write. Responses carry `updatedAt`; a stale response never
overwrites a newer record.

## 3. Rollout

| Step | Scope | Status |
|---|---|---|
| 1 | `server/live-events.ts` + `/api/events`; tasks as the first topic; collab server publishes on `vault_events`; `server/task-events.ts` and `/api/tasks/events` removed | done 2026-12-05 |
| 2 | Client bus + `LiveProvider` + TanStack Query; tasks/assets window events routed through the bus | done 2026-12-05 |
| 3 | Live file tree: `GET /api/workspace/items` + `/tree`, normalized tree cache, publishes from every document/folder/share write, `router.refresh()` gone from tree mutations | done 2026-12-05 |
| 4 | Live assets: publishes from asset writes; panel, library and Bin on TanStack Query | done 2026-12-05 |
| 5 | Friends, settings across tabs, public gallery | done 2026-12-05 |

## 4. Risks and rules

- Publishing never fails the write: `publishLiveEvent` logs and swallows.
- Publish after the write commits (or inside its transaction, which Postgres
  delivers on commit); never before.
- The SSE stream re-checks that the user is still active every few minutes
  and closes when not (EventSource then gets 401 and stops).
- The collab server publishes `tasks` exactly as before (only when task lines
  changed) and `docs` at most once a minute per document (recency), so typing
  stays quiet.
- Core code must not name an extension: topics are core concepts; `tasks`
  stays because the task index is core (`server/tasks-data.ts`).

## 5. As built (2026-12-05) and follow-ups

**Where each piece lives.**
- Tree: `server/workspace-tree.ts` (shared mapping; list functions take an
  optional `{ ids }` filter applied after their recursive walks, so roles and
  "via" folders match the full listing), `server/workspace-tree-live.ts`
  (publish helpers, `documentAudienceBefore`/`folderAudienceBefore`,
  `publishDocumentSaved`: body-only saves at most once a minute per document
  per process, at once when the title or icon changed), `lib/live/workspace-tree.ts`
  (normalize/upsert/remove/derive; each document carries `version` = server
  `updatedAt`, which local patches never move), `lib/live/workspace-tree-sync.ts`
  (one serial fetch queue). Background tabs show live titles (display only;
  the active tab follows its page, whose editor may hold a newer title).
- Assets: `server/asset-live.ts` (`publishAssetsChanged`, owners as explicit
  recipients because a deleted row has no owner to resolve); hidden panel =
  disabled query, so notices only mark it stale. Admin tier moves notify the
  user. Skipped on purpose: upload start, renditions made on first view or by
  the daily backfill, last-viewed stamps.
- Friends/settings/public: `components/live/LiveRouteRefresh.tsx` and
  `LiveSettingsSync.tsx` (debounced `router.refresh()`; theme applied
  client-side only if the tab still shows the previous stored theme);
  `useServerSyncedState` adopts new stored values in an open settings form
  only while it is untouched. The public list is fetched by the gallery and
  search panels, never the always-mounted chrome, because `public` goes to
  every connected user.
- Collab server: `docs` at once when the frontmatter icon changes.
- `e2e/live-updates.spec.ts` drives the path from a `vault_events` notice to
  an open Files panel: create, rename and delete for the owner; share and
  revoke reaching the dev collaborator; no fetch for a notice outside the
  audience.

**Follow-ups, done 2026-12-06.**
- Share pickers (document sharing, folder settings) read friends through
  `useLiveFriends` (`lib/live/friends.ts`, `GET /api/workspace/friends`),
  refetched on `friends`; kept fresh by notices alone (`staleTime: Infinity`),
  and the folder dialog's query runs only while it is open.
- `AssetLibraryClient` keeps view and show-names in `useServerSyncedState`, so
  a choice saved in another tab arrives with the `settings` refresh.
- Snippet CSS reaches every reader: attach, detach, reorder, a CSS edit and a
  delete publish `styles` with the document ids (the snippet's own, read
  before a delete), and the document page mounts `LiveRouteRefresh` on
  `styles` filtered to its id (`useLiveRouterRefresh`'s `ids` option). A
  rename or description edit publishes nothing.
- `settings` notices name the setting; the tree refetches only for the pins
  and the Bin retention (`treeSettings` in `lib/live/bindings/tree.ts`), or a
  notice without ids (a reconnect).
- Tier edits notify the tier's users (`listTierMemberIds`: members, plus
  users without a tier while it is the default); setting the default notifies
  every default follower; a delete notifies the members read before it.
- Folders carry `version` (the folder's `updated_at`; for a shared folder the
  later of it and the share's along the chain), guarded like documents in
  item merges and whole-tree replaces, so a layout snapshot rendered before a
  rename no longer undoes it.

**Still open.** Public pages (`/public/<slug>`, share links) have no live
stream; their readers see snippet changes on reload.

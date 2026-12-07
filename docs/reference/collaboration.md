# Collaboration

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §10
> ("Collaboration Implementation"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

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

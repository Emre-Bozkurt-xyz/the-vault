# Vault — MCP Integration Plan (AI document read/edit)

> **State, 2026-12-06:** In progress. What is left is in "Open steps" at the end
> of this file, which is the only record of this plan's progress. Status text
> elsewhere in this plan is older.

Status: **In progress** (Phase 1 underway)
Owner: Emre
Created: 2026-06-29

Goal: let external AI assistants (Claude, ChatGPT, etc.) read and edit a user's
Vault documents directly, the way they edit files in a coding workspace — without
building or being listed as an "official connector," and without conflicting with
the live collaborative editor.

The mechanism is a **remote MCP (Model Context Protocol) server** hosted inside this
Next.js app at `/api/mcp`, authenticated with our own OAuth, exposing document
tools that reuse the existing `server/documents.ts` permission-checked functions
for reads and the **Yjs/Hocuspocus collaboration layer** for writes.

---

## Why MCP (and not the alternatives)

- **Official connectors** (ChatGPT apps / Claude directory connectors) are the same
  underlying tech as MCP plus a gated review/listing process. We don't need public
  discoverability, so we skip the directory.
- **Local stdio server + personal access token** was rejected: it pushes setup work
  onto the user (install a script, paste a token) and the token system would be
  throwaway once hosted.
- **Remote MCP with OAuth** (this plan) gives a "paste a URL, sign in" experience,
  works for multiple users, and reuses identity we already have.

The big leverage: **the hard parts already exist.** Per-user permissions live in
`server/documents.ts` / `lib/permissions.ts`; collaborative, conflict-free editing
and all persistence (markdown column, version snapshots, asset reconcile, metadata
sync) live in `scripts/collab-server.mjs`. MCP is mostly glue over both.

---

## Settled design decisions

1. **Read freshness — snapshot for reads, live for edits.**
   `list_documents` / `search_documents` / `read_document` read the fast Postgres
   `documents.markdown` snapshot (can be ≤ ~1.5s stale during active editing, due to
   the collab server's 1.5s store debounce). `edit_document` resolves its anchors
   against the **live Y.Doc** it connects to anyway, so writes are never stale.

2. **Write attribution — as the user, reason `'assistant'`.**
   AI edits are an "on behalf of" action: the user prompted them and is accountable,
   so version snapshots are attributed to the authenticated user (real `created_by`
   FK), with `document_versions.reason = 'assistant'` so they remain distinguishable.
   History UI should surface that reason (e.g. "Emre · via assistant"). A distinct
   synthetic actor was rejected — it muddies accountability and fights the existing
   real-user FK. Revisit only if we add *autonomous* (no-human-in-loop) agents.

3. **OAuth — self-hosted minimal authorization server.**
   `/api/mcp` is protected by an OAuth 2.1 AS we run inside Next.js (~4-5 endpoints)
   that **delegates actual login to the existing NextAuth session**. This keeps a
   single identity system (our `users` table, existing Google/GitHub logins), no user
   migration, and no external dependency. A managed provider (WorkOS/Stytch/etc.) was
   rejected to avoid a second identity system to map against.

---

## Architecture / topology

```
Claude / ChatGPT ──OAuth──▶ Next.js  /api/mcp        (MCP protocol + auth + tools)
                                 │
                     read  ──────┼──────▶ Postgres snapshot (documents.markdown)
                     write ──────┘──────▶ Collab server as a Yjs client (ws)
                                              │
                                              └─ onStoreDocument →
                                                 documents.markdown, document_versions,
                                                 document_assets, document_metadata
```

Hard rule: **the MCP server never writes `documents.markdown` directly.** It joins
the document as a Yjs participant (exactly like a browser editor) so edits merge
conflict-free with anyone editing live, and the existing `onStoreDocument` pipeline
performs all persistence. We write zero new persistence logic.

### Document model recap (grounding the write path)

- Markdown is a flat `Y.Text` named `"markdown"` in each document's `Y.Doc`
  (`scripts/collab-server.mjs` `onLoadDocument`/`onStoreDocument`).
- Yjs state persists to `document_collab_states.yjs_state`; markdown snapshot to
  `documents.markdown`, written by `onStoreDocument` (debounced 1.5s).
- Collab auth is an HMAC token `v1.<base64url(payload)>.<sig>` over `AUTH_SECRET`,
  already minted by `lib/collab-token.ts` `createCollabToken({documentId, userId,
  role, name, email, image, shareLinkId})` and verified by the collab server's
  `onAuthenticate` (which independently re-checks DB permissions and requires
  `role ∈ {owner, editor}`).

Because markdown is a flat `Y.Text`, an edit is a minimal CRDT delta at an offset
(`ytext.delete(i, n); ytext.insert(i, s)`), which merges cleanly with concurrent
edits elsewhere in the doc.

---

## Tool catalog

| Tool | Backed by | Notes |
|---|---|---|
| `list_documents` | `listDocumentsForUser` + `listSharedDocumentsForUser` | owned + shared |
| `search_documents` | user-scoped variant of `listPublicDocuments` | reuse `buildPublicDocumentSearchWhere` |
| `get_outline` | `extractMarkdownHeadingOptions` (`lib/wiki-links.ts`) | cheap navigation, no full body |
| `read_document` | `getDocumentForUser` | supports `range` / `heading` slicing |
| `create_document` | `createDocumentAction` (adapted to return id, not redirect) | |
| `edit_document` | **new** collab-client write path | anchored search/replace, see below |
| `append_to_document` | **new** collab-client write path | anchorless insert at end |
| `insert_at_heading` | **new** collab-client write path | anchorless insert relative to a heading |

**As built (2026-10-06, "workspace context" pass).** Plans above were the
starting point; the live catalog is in `lib/mcp/*-tools.ts`. Read tools load one
`loadWorkspaceSnapshot` (`lib/mcp/workspace-context.ts`): owned + shared +
collaborator documents filed in the user's folders, each with `folderPath` and
`path` (`Folder/Sub/Title`), so same-named documents in different folders are
distinguishable. Folder arguments everywhere accept an id or a path
(`resolveFolderRef`, case-insensitive, ambiguity refused).

| Tool | Notes |
|---|---|
| `list_folders` | Visible folder tree as paths, access, document counts; `includeDocuments` gives the whole tree |
| `list_documents` | Flat list with path/folder/source/role/tags; `folder` (+`recursive`), `scope`, `tags`, `sort`, `limit`/`offset` |
| `search_documents` | Multi-term AND over title + folder path + body (quoted phrases), ranked, returns 1-based hit lines; `folder` filter; pure ranking in `lib/mcp/workspace-index.ts` (in-memory, not `listPublicDocuments`) |
| `get_outline` / `read_document` | Add path, tags, `lineCount`, heading line numbers, and the returned slice's `lines` range |
| `list_deleted_documents` | Bin listing to pair with `restore_document` |
| `search_assets` / `read_asset` | The caller's own uploads by text, tags and kind; `read_asset` (2026-12-11) returns one image as an MCP image block, see below |
| `create_document` | Optional `folder` (needs folder edit rights; inherited tags synced). 2026-12-06 (docs/31): with `markdown` omitted the body is the folder's `.template`, filled; with it supplied the text is kept; either way the result names a readable template (`template: {id, path}`, `note`). Optional `now` (`YYYY-MM-DDTHH:mm:ss`) for the date macros |
| `move_document` / `create_folder` | Filing and folder creation via `server/folders-data.ts` (`moveDocumentToFolderForUser`, `createFolderForUser`), shared with the sidebar actions |
| `list_extension_actions` | Also returns `disabledExtensions` (installed, off, with their action ids) so an agent can ask the user to enable one |
| `get_context` | 2026-12-06 (docs/30): the caller's `.kb` knowledge base in one call: README, Index and the notes most relevant to a `task` |
| `read_document` / `get_outline` | 2026-12-06: also return `links` (outbound, backlinks, unresolved) |
| `search_documents` | 2026-12-06: ranked, whole words and word starts, partial matches listed lower with `matchedTerms`/`missedTerms` (no longer a strict AND) |

The server also sends MCP `instructions` (`lib/mcp/instructions.ts`) describing
the find → read → edit workflow and when to use extension actions.

**Answers an agent can afford (2026-12-17).** Where the tables here disagree
with this, this wins. Nothing is out of reach; it is only not sent unasked.
`server/mcp-size.integration.test.ts` measures it (characters, over this repo's
docs as notes):

| | Before | After |
|---|---|---|
| Instructions, every conversation | 5,163 | 1,905 |
| Tool list, every conversation | 34,090 | 27,183 |
| Extension actions: all, then one extension | 59,547 | 2,143 + 3,842 |
| Listing 80 documents | 30,068 | 5,759 (50 a page) |
| Search, two words | 21,089 | 6,241 |
| `get_context` with a task | 22,107 | 12,484 |
| Reading a 71,000-character document | 70,938 | 23,989 (first part) |
| Snippet guide: opening, then two sections | 22,923 | 1,025 + 4,860 |

- *Documents by path.* Every `documentId` and folder argument takes an id, a
  `[[doc:<id>]]` link or an exact path, looked up only among what the user can
  open (`lib/mcp/document-ref.ts`, `resolveDocumentId`). A path two documents
  share is refused with their ids. Moves and renames return the new path.
- *Text as text.* Facts come as one line of JSON and Markdown or CSS in a block
  of its own, unescaped, so edit anchors can be copied from it.
- *Say what is unusual.* Listings leave out the owner's own role, `private`,
  empty tags and the title (it ends the path). Each tool's description says so.
- *Long texts in parts.* A read gives about 24,000 characters, then `rest`:
  where to continue and the headings to come. `maxChars` raises it to 400,000.
  Links come with a read from the top, without those whose id the text has.
- *Extension actions in two steps.* An overview, then one extension's actions
  with each input as a short type (`lib/mcp/schema-signature.ts`) and the
  extension's `agentGuide`. A wrong input is answered with the expected one.
- *Failed edits help.* An anchor that misses only by spacing, quotes, dashes or
  case is answered with the text that is there; an ambiguous one with its lines.
- *Effects declared.* `lib/mcp/annotations.ts`; `server/mcp-tools.test.ts` holds
  them to the rate limiter's list of writes, and caps the tool list's size.
- *Nothing fails in silence* (2026-12-17, found by the plugin's evals). A tool
  refuses arguments it does not have (`lib/mcp/register.ts`); `path` given to
  `create_document` used to make an untitled document in the root. It now takes
  `path` for folder and title in one. `linkWarnings` says when a new link names
  a path, which links nowhere. `list_folders` marks folders with a template.
- *How to write a good note* (2026-12-17). `read_guide` also serves guides for
  agents from `content/agents`, not shown on the site. `writing-notes` is the
  plugin's `write-notes` skill, generated from it (`npm run server-guide` there;
  never edit it here). The instructions and the writing tools ask for it before
  the first write, so apps that cannot install the plugin get it too: with only
  the connection, the plugin's evals went from 62 to 71 of 72 checks.
- *News in passing* (2026-12-17): told of something a note records, an agent
  finds the note and offers to update it. In the plugin's evals it did so 10
  times of 10; 9 of 10 replies to small talk said nothing about notes.
- Fixed with it: a two-word tag became two tags, and `list_versions` sent
  collaborators' email addresses.

**`read_asset` (2026-12-11).** So an agent can look at an image embedded in a
document. Input: `assetId` (an id, `asset:<id>` or the whole embed) and optional
`maxDimension` (default 1568, 64 to 2048).

- *Access* is the browser's rule (`getReadableAssetThroughAnyDocument` in
  `server/assets.ts`, which only asks `getReadableAsset`): own or public, or
  embedded in a document the user can open. Narrower than the browser in three
  ways: binned assets are refused even to their owner, banned users get nothing,
  and a private asset's description goes to its owner only. Missing and forbidden
  answer the same.
- *Output* for PNG, JPEG, WebP and GIF: a copy re-encoded with `sharp`
  (`lib/mcp/asset-image.ts`; longest side fits, base64 at most 1,000,000
  characters, metadata stripped, first frame only; PNG stays lossless when it
  fits, else JPEG, or WebP with transparency) plus a text block with id, name,
  alt text, description and both sizes. Other kinds, originals over 64 MiB and
  undecodable images return the metadata with a note. No PDF rendering.
- `read_document` does not attach images inline.

**Visuals (2026-12-14).** Agents write drawn `svg` and `html render` fences with
the ordinary document tools. `get_visual_guide` (`lib/mcp/guide-tools.ts`)
serves the shipped guide `content/docs/customization/visuals.md`, whole or one
`section`. `create_document`, `edit_document`, `append_to_document` and
`insert_at_heading` return `visualWarnings` (line and message) for drawn fences
the call added that will not run, load or scale, or that read a variable nobody
defines (`lib/visuals/check.ts`), and, since 2026-12-14, Mermaid diagrams that
do not parse (the extension's `checkFence`, run on the server).

**Snippets (2026-12-11).** CSS snippets for agents, in `lib/mcp/snippet-tools.ts`,
over the owner-checked helpers in `server/snippets.ts` that the Snippets page
uses. A snippet argument takes an id or a name (exact, then case-insensitive when
unique).

| Tool | Notes |
|---|---|
| `get_snippet_guide` | The shipped guide `content/docs/customization/css-snippets.md` (classes, variables, allowed CSS, limits, examples), whole or one `section` |
| `list_snippets` | The caller's snippets (status, size, `attachedCount`) and the limits; with `documentId`, that document's attached snippets in order |
| `read_snippet` | Source CSS, status, the compiler's diagnostics, documents it styles (with paths) |
| `create_snippet` | Name, description, CSS, optional `attachTo` (checked before creating); returns status and diagnostics |
| `update_snippet` | Name, description, and CSS whole (`css`) or as anchored `edits` (as `edit_document`) |
| `set_document_snippets` | The document's full ordered list: attaches, detaches and reorders in one transaction |

- *Owner only*, as in the app: attaching, and seeing a document's snippets,
  needs the document's owner and the caller's own snippets. A collaborator gets
  "owner only"; a stranger gets the usual not found. `read_document` lists
  `snippets` only on the caller's own documents.
- *No delete.* Snippets have no Bin, so agents detach instead (decided with the
  user, 2026-12-11).
- *Live*: the same notices as the UI (`server/snippet-events.ts`): `styles` for
  the affected documents, `settings` for the owner's other tabs.
- The three writes count against the write budget.

### Efficient editing contract (Copilot/Claude-style)

The agent must **never resend the whole document**. We use anchored
search-and-replace, the proven model-friendly pattern (Claude's own `str_replace`
editor; Aider SEARCH/REPLACE; Copilot patch-apply) — not line numbers (go stale on
any concurrent edit) and not whole-file rewrites (token-wasteful).

`edit_document(id, edits[])`, each edit `{ old_string, new_string }`:
- Server locates `old_string` in the live `Y.Text`, applies a minimal delete+insert
  delta. Multiple edits apply in **one Y transaction** → one atomic version snapshot.
- **Uniqueness rule:** `old_string` matching 0 times → `"anchor not found, re-read
  the section"`; matching >1 → `"ambiguous, add surrounding context"`. This doubles
  as the staleness guard: if a live editor changed that exact text, the anchor fails
  loudly and the agent recovers by re-reading instead of corrupting silently.

Reads stay cheap and navigable so context rarely holds the whole doc:
- `get_outline(id)` → headings (level/text/slug) with offsets.
- `read_document(id, { range?, heading? })` → full doc, a line range, or one section.
- Reads return a lightweight `version` token (`updatedAt` or a hash of the Y state
  vector). Edits may echo it; because the backend is a CRDT we **merge** rather than
  reject on mismatch — the token is advisory so the agent knows the doc moved.

Anchorless convenience writes (most common LLM operations, can't fail on staleness):
`append_to_document(id, markdown)`, `insert_at_heading(id, heading, markdown,
position)`.

Edit results are compact: `{ ok, applied, version }` — never echo the new document.

---

## OAuth (self-hosted minimal AS)

MCP remote clients require OAuth 2.1 + PKCE, metadata discovery, and **Dynamic
Client Registration** (RFC 7591) — the client (Claude) registers itself; we can't
pre-issue a `client_id`. NextAuth is an OAuth *client*, not a server, so we add a
thin AS that delegates the human login step to the existing NextAuth session.

Endpoints:
- `/.well-known/oauth-protected-resource` (RFC 9728) → points at our AS.
- `/.well-known/oauth-authorization-server` (RFC 8414) → AS metadata.
- `/oauth/register` — Dynamic Client Registration.
- `/oauth/authorize` — checks the NextAuth session cookie (redirect to `/login` if
  absent) → consent screen → issues an auth code bound to `users.id` (PKCE).
- `/oauth/token` — PKCE code/refresh exchange → **opaque** access token stored in a
  new `mcp_tokens` table (revocable; audience-bound to the MCP server, RFC 8707).

A `withMcpAuth` middleware on `/api/mcp` resolves bearer → `users.id`; every tool
then calls the existing permission-checked `server/documents.ts` functions.

### User-facing auth flow (both paths look the same to the user)
1. User pastes `https://vault.ems-place.com/api/mcp` into Claude's "add connector."
2. Claude discovers our OAuth endpoints, opens a browser to `vault.ems-place.com`.
3. If not already signed in, they see our normal `/login` (Google/GitHub).
4. Consent screen: the app's self-reported name (marked "Name not verified"), where it
   returns to, what it can do, the signed-in account — Approve / Deny.
5. Approve → window closes → connected. The app then appears in Settings → Connected
   apps, where it can be revoked.

---

## Phased rollout

- **Phase 1 — MCP skeleton, read-only, no OAuth.** Streamable HTTP transport at
  `/api/mcp` via `mcp-handler` over the installed `@modelcontextprotocol/sdk`. Tools:
  `list_documents`, `search_documents`, `read_document`, `get_outline`. Acting user
  resolved from a dev fallback (`MCP_DEV_USER_ID`) / NextAuth session so we can drive
  it from MCP Inspector / Claude Desktop before OAuth exists. Validates the protocol
  end-to-end.
- **Phase 2 — Collab-safe writes.** A HocuspocusProvider-based write client that mints
  a token via `createCollabToken`, connects to `NEXT_PUBLIC_COLLAB_URL`, applies
  deltas, flushes. Ship `edit_document` (anchored) + `append_to_document` /
  `insert_at_heading`. Iterates against the dev session — no OAuth needed yet.
- **Phase 3 — OAuth.** Self-hosted minimal AS + DCR + `mcp_tokens` + token middleware.
  Flip `/api/mcp` from dev-stub to real bearer auth. Gate to hosted / other users.
- **Phase 4 — Hardening.** Per-token rate limits, consent screen polish, `'assistant'`
  version reason surfaced in history UI, observability, decision on read-from-live vs
  snapshot while an edit session is hot. **Done 2026-12-02** except read-while-hot
  (still open, below):
  - *Rate limits* are per **grant** (client + user), not per token, because tokens
    rotate hourly: 120 tool calls a minute, of which at most 30 may write (built-in
    write tools, and `run_extension_action` when the action `mutates`; an unknown action
    counts as a write) and at most 30 may be `read_asset` (added 2026-12-11). 30 matches the per-document cap on kept `assistant` versions.
    `initialize`, `tools/list` and notifications are never limited. A refused call gets
    a JSON-RPC error with HTTP 200 (code `-32029`, `data.retryAfterSeconds`), so
    clients report a failed call instead of a broken connection. The OAuth endpoints are
    limited too: `/oauth/register` 20 per address per hour, `/oauth/token` 60 per
    address and 30 per `client_id` per minute (429 + `Retry-After`), the consent form
    20 submissions per user per 10 minutes. Claude's backend calls register and token
    from shared addresses, hence the generous per-address numbers.
  - *Consent:* the request and client are validated before login; an unknown client or
    an unregistered or unsafe redirect URI ends on an error screen, never a redirect.
    Registration refuses unsafe redirect URIs (`https`; `http` only to loopback; a
    private-use app scheme; never a fragment, credentials, or a script/file scheme).
  - *Observability:* one JSON log line per tool call (tool, extension action id,
    read/write, outcome, user id, client id, duration; never arguments, results, error
    text or tokens) and an in-memory usage record per grant (counters, last 20 calls),
    shown on Settings → Connected apps with last-used time and Revoke. No schema
    change: usage resets on restart, and the newest token's issue time stands in as the
    durable "last active" hint.

---

## Schema additions (Phase 3)

- `mcp_clients` — dynamically registered OAuth clients (client_id, redirect_uris,
  metadata, created_at).
- `mcp_auth_codes` — short-lived authorization codes (code hash, client_id, user_id,
  PKCE challenge, redirect_uri, expires_at).
- `mcp_tokens` — issued access/refresh tokens (token hash, client_id, user_id, scope,
  audience, expires_at, revoked_at).

(No schema change for Phases 1–2; writes reuse existing tables via the collab server.)

---

## Open / deferred items

- **Read while hot:** reads use the snapshot; if an `edit` session is live we already
  resolve anchors against the live doc. Revisit whether `read_document` should
  optionally read live when a session is open (Phase 4).
- **Concurrency token format:** `updatedAt` vs Y state-vector hash — decide in Phase 2
  when the edit client is concrete.
- **Rate limiting / abuse:** done in Phase 4 (per grant, in process; Vault runs as one
  instance, so a shared store is only needed if that changes).
- **Token row growth:** every hourly refresh leaves a revoked `mcp_tokens` row behind;
  nothing prunes them yet.
- **Scopes:** start with a single `documents` scope; split read/write scopes later if
  needed.
```

---

## Open steps

Moved here from the progress tracker on 2026-12-06. Update this table as
steps move: `[ ]` not started, `[~]` in progress, `[x]` done.

| State | Step | Notes |
|---|---|---|
| [ ] | Read-while-hot | The open item left after Phases 1-4 (status table, 2026-12-06); see "Open / deferred items" |

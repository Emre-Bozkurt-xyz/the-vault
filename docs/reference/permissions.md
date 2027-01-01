# Permission model

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §7
> ("Permission Model Implementation"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

Current permission status:

```txt
Implemented for document read/edit/share/delete/publish checks.
```

Roles currently supported:

```txt
owner
editor
viewer
```

Important files:

| Path | Purpose |
|---|---|
| `lib/permissions.ts` | Permission helpers, once created |

Current permission helpers:

```txt
getDocumentAccess(userId, documentId)
canReadDocument(userId, documentId)
canEditDocument(userId, documentId)
canShareDocument(userId, documentId)
canDeleteDocument(userId, documentId)
canPublishDocument(userId, documentId)
```

Rules currently enforced:

| Rule | Enforced? | Where |
|---|---:|---|
| Owner can read own document | Yes | `lib/permissions.ts`, `server/documents.ts` |
| Owner can edit own document | Yes | `lib/permissions.ts`, `server/documents.ts` |
| Editor can edit shared document | Yes | `lib/permissions.ts`, `server/documents.ts` |
| Viewer can only read shared document | Yes | `lib/permissions.ts`, document route renders read-only |
| Unauthorized users cannot read private docs | Yes | `getDocumentForUser()` returns null and route calls `notFound()` |
| Only owner can share | Yes | `shareDocumentAction()`, role update/remove actions |
| Share links grant dynamic read/edit access | Yes | `getDocumentByShareLink()`, `/share/[token]`, optional `shareLinkId` save checks |
| Only owner can publish | Yes | `publishDocumentAction()`, `unpublishDocumentAction()` |
| MCP `read_asset` opens only what the browser would: own or public asset, or one embedded in a document the user can read (never via a share link); never a binned asset, never for a banned user | Yes | `getReadableAssetThroughAnyDocument()` in `server/assets.ts` (asks `getReadableAsset()` only), `lib/mcp/read-asset.ts` |
| MCP snippet tools reach only the caller's own snippets, and a document's snippets (list, attach, detach, reorder) only on documents the caller owns; a collaborator is told "owner only", a stranger gets not found | Yes | `server/snippets.ts` (`assertDocumentOwner`, owner-scoped queries), `lib/mcp/snippet-tools.ts` (`getDocumentForUser` first), `server/snippets.integration.test.ts` |
| A media folder member reads the folder and everything under it, nothing beside or above it; an editor also uploads, makes subfolders, renames, moves within it and bins. Changing a folder itself needs the role on its **parent**, so a shared folder's own name and place are its owner's | Yes | `server/asset-folder-access.ts` (`getFolderAccess`, `getAssetAccess`), `withTree` in `server/asset-folders.ts` |
| Only a media folder's owner restores, deletes for good, changes gallery visibility, makes view links, or sees and manages its people; a member can only leave | Yes | `server/asset-folder-sharing.ts`, `server/asset-share-links.ts`, `updateAssetForUser()` |
| A media folder's join link (`/join/<token>`) needs a signed-in account and a click, writes an ordinary permission row, never lowers a role, and is replaced when the owner removes someone | Yes | `joinFolder()`, `removeFolderMember()` |
| Group member gets editor (never more) on the group's documents | Yes | `lib/permissions.ts` `isMemberOfGroup()`; SQL twin in `scripts/collab-server.mjs` `onAuthenticate` |
| Group membership never grants share/delete/publish | Yes | `getDocumentAccess`: `canShare`/`canDelete`/`canPublish` stay tied to `isDocOwner` (direct `document_permissions` role), untouched by the group branch |

Known permission caveats:

```txt
- No current share-link permission caveat. Temporary members-editor link access is dynamic and works for both normal saves and Yjs collaboration while the link is active.
- Group membership revocation (Den embed bridge) is connect-time only: an already-open collab socket for a removed member keeps editing until their next reconnect, since immediate socket disconnection would need a separate admin channel into the Hocuspocus service. Deliberately deferred (docs/01_PROGRESS_TRACKER.md Phase 20, "Future work: immediate collab revocation on member removal").
```

Manual permission tests performed:

| Test | Result | Date |
|---|---|---|
|  |  |  |

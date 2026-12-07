# Document system

> How this part of Vault works today. Edit it when the behavior changes
> (`AGENTS.md` §6). Until 2026-12-06 this was `project-knowledge.md` §8
> ("Document System"). A "§N" in the text below is an old section number of that
> file; `docs/project-knowledge.md` maps each one to its file.

Current document status:

```txt
Basic private document CRUD, sharing, and public publishing are implemented.
```

Document storage format:

```txt
Markdown text in `documents.markdown`
```

Important files:

| Path | Purpose |
|---|---|
| `db/schema.ts` | `documents` and `document_permissions` tables |
| `server/documents.ts` | Create, update, archive, history, sharing, list, and fetch document functions |
| `app/workspace/page.tsx` and `components/workspace/WorkspaceFileBrowser.tsx` | Workspace new-tab page, compact document list, and create form |
| `app/docs/[docId]/page.tsx` | Protected editor/viewer route |
| `lib/markdown.ts` | Shared Markdown limits |

Current document actions:

```txt
createDocumentAction()
saveMarkdownDocumentAction()
saveDocumentTitleAction()
createManualDocumentVersionAction()
restoreDocumentVersionAction()
archiveDocumentAction()
shareDocumentAction()
shareDocumentWithFriendAction()
updateCollaboratorRoleAction()
removeCollaboratorAction()
updateDocumentShareLinkAction()
publishDocumentAction()
unpublishDocumentAction()
listDocumentsForUser()
listSharedDocumentsForUser()
listPublicDocuments()
listDocumentVersionsForUser()
getDocumentForUser()
getDocumentForUserWithOptionalShareLink()
getDocumentByShareLink()
getPublicDocumentBySlug()
```

History behavior:

```txt
- Automatic history stores the previous document state before an overwrite.
- Normal saves and title saves create batched `reason = auto` checkpoints.
- Collaboration persistence creates batched `reason = collab` checkpoints.
- Users with edit access can create manual restore points from the document action panel.
- Restoring a version creates `reason = before_restore` first, then writes the selected title/Markdown back to `documents`.
- Archiving creates `reason = before_archive` before soft delete.
- The document page lists only recent checkpoint metadata/previews; restore loads the full Markdown server-side by version id.
```

Sharing behavior:

```txt
- Sharing now opens from a modal on the document page instead of the older right-side share panel.
- `shareDocumentAction()` accepts the reusable smart user search field: selected suggestions submit `users.id`, while manual entry falls back to exact username or email lookup.
- The share user picker can prioritize existing friends while still searching all registered users.
- Reusable user-search suggestions only render while the input is focused, so stale suggestion popovers do not cover the share modal after focus moves elsewhere.
- Sharing still checks `canShareDocument()` server-side and stores collaborator relationships by `users.id`, not username/email.
- Collaborators are displayed as compact thin access rows in the share modal. Owner rows cannot be removed or downgraded.
- `updateDocumentShareLinkAction()` lets owners enable, disable, or change the access level of one stable copyable link. Modes are off, anyone-viewer, members-viewer, and members-editor.
- Link setting updates revalidate the document route without redirecting, so the share modal can stay open after saving link settings.
- `/share/[token]` renders read-only access for anonymous visitors when allowed and emits OpenGraph/Twitter metadata plus `/share/[token]/og` preview images for anonymous-readable links. Signed-in Vault members opening a members-editor link are redirected into `/docs/[docId]?share=...`, where saves and collaboration room access are authorized by the share link instead of a permanent permission row. Sign-in-only viewer links keep generic metadata to avoid leaking private document titles/snippets.
```

Current routes:

| Route | Status | Purpose |
|---|---|---|
| `/` | Implemented | Public homepage/app shell |
| `/login` | Implemented | GitHub/Google OAuth sign-in |
| `/api/auth/[...nextauth]` | Implemented | Auth.js handlers |
| `/api/health` | Implemented | App and database health check |
| `/healthz` | Implemented | App-only lightweight health check |
| `/dashboard` | Protected placeholder | Server-side auth guard redirects logged-out users to `/login` |
| `/dashboard/friends` | Implemented | Friend request and friend list page |
| `/dashboard/settings` | Implemented | Account/settings page |
| `/docs/[docId]` | Implemented | Protected document editor/viewer |
| `/public/[slug]` | Implemented | Public read-only document page |
| `/share/[token]` | Implemented | Copyable document share-link route |

Known document caveats:

```txt
-
```

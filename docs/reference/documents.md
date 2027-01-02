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
createDocumentFromTemplateAction()
createDocumentFromLinkAction()
openFolderTemplateAction()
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

Templates (`lib/document-templates.ts`, `lib/folder-templates.ts`, `lib/template-macros.ts`; user guide `content/docs/getting-started/templates.md`):

```txt
- The New document dialog (`components/workspace/NewDocumentDialog.tsx`, opened by `openNewDocumentDialog`) offers built-in templates, "Your templates" (documents in a folder named "Templates") and, first, "From this folder". `createDocumentFromTemplateAction` makes the document: `doc:<id>` templates need `getDocumentAccess(...).canRead`; its macros are filled on the server (below). Built-in `defaultTitle`s are filled on the client (`localTemplateContext`) for the suggested title, which is then sent as typed.
- Macros (2026-12-06, plan 31 slice 2), `expandMacros` in `lib/template-macros.ts`, pure and unit-tested: `{{title}}`, `{{date}}` (YYYY-MM-DD), `{{time}}` (HH:mm), `{{weekday}}`; `{{date:FORMAT}}` / `{{time:FORMAT}}` with Moment-style tokens (`YYYY YY MMMM MMM MM M DD D dddd ddd HH H hh h mm ss A a`, `[literal]`, English names, longest token first); one offset on `date`/`time` (`{{date+3d}}`, `{{date-2w:dddd, MMM D}}`, units `d w M y`, 1-4 digits; month/year steps clamp to the month's last day); `{{folder}}`, `{{folderPath}}`, `{{author}}`; `{{cursor}}`. Names case-insensitive, formats and units case-sensitive, whitespace inside the braces tolerated, unknown or malformed `{{…}}` left as written, one pass (a filled value is never expanded again). The result carries the first `{{cursor}}`'s index; every `{{cursor}}` is removed.
- The clock: both create actions take `now`, the creator's wall clock as `YYYY-MM-DDTHH:mm:ss` with no zone (zod: regex plus `isLocalTimestamp`, which rejects Feb 30, 24:00 and the like), built on the client by `localTimestampOf(new Date())`. Date arithmetic runs on its components through UTC dates (`setUTCFullYear`), so no server zone or DST shift reaches the output. Link-create's `now` is optional; without it the server's own clock is used.
- `fillTemplateForCreator` (in `server/documents.ts`, not exported) fills `{{folder}}`/`{{folderPath}}` for the folder the document is actually filed in (after `canEditFolderContents`), through `folderMacroValuesForUser` (`server/folder-templates-data.ts`): the name and path from `listAccessibleFoldersForUser`, so a folder shared on its own shows only its own name, never its unshared parents'. Looked up only when the text uses a folder macro (`usesFolderMacros`). `{{author}}` is the nickname, else the username, else empty; never the email, because the value is written into document text that may be shared or published.
- `createDocumentFromTemplateAction` returns `caret: { offset, length } | null`: the `{{cursor}}` position and the text length in CodeMirror's terms (`editorPosition`: a `\r\n` pair counts once). The dialog hands it to the editor (`lib/new-document-caret.ts`; `docs/reference/editor.md`) and then leaves focus alone on close (`finalFocus`). Link-create drops the marker.
- Folder templates (2026-12-06, docs/31_FOLDER_TEMPLATES_PLAN.md): a document titled `.template` (trimmed, any case) filed in a folder applies to new documents in that folder and below; the nearest one wins, the lowest id within one folder; a root `.template` applies to nothing. `findFolderTemplate` / `folderTemplateCandidates` are the one pure resolver (ancestry rules of `resolveFolderAncestry`).
- Dialog: the "From this folder" card ("<folder> template", "From folder template") is preselected for a folder that resolves to one and follows the Folder picker until the user picks a card; a picked folder template that no longer applies gives way to following again. Its suggested title is "Untitled document". It is sent as `doc:<id>`, so no new server path. Folder templates are left out of "Your templates". The dialog receives the user's own folders and documents and the shared ones (`WorkspaceChrome` passes `lists.folders`, `lists.owned`, `lists.sharedFolders`, `lists.shared`). A document can be filed in an own folder or in a shared folder the user edits (`role === "editor"`; the server re-checks with `canEditFolderContents`), so "New document" from such a folder opens with it chosen. The template is looked up over every folder the user can see (viewer-role ones included) and every document they can read, so an editor of someone else's folder is offered the owner's template.
- Link-create (`createDocumentFromLinkAction`, the `[[link]]` completion's "Create …") applies the folder template automatically: `resolveFolderTemplateForUser` (`server/folder-templates-data.ts`, no "use server") walks up from the folder through the folders the creator can see (`listAccessibleFoldersForUser` + `resolveFolderAncestry`) and takes the nearest `.template` they can read through `getDocumentAccess`. The walk ends at the first folder they cannot see, so a template above an unseen folder never applies, even one shared with them directly: the same rule, over the same folders, that the dialog follows, so every creation path picks the same template. The client sends its local `now` (see the clock above). The action returns the filled `markdown` so the editor's link map can embed it at once.
- Card thumbnails (built 2026-12-06, plan slice 4): built-in cards keep their hand-picked `preview`. The folder-template card and "Your templates" cards draw a skeleton of the template's structure: `templateSkeleton` (`lib/template-skeleton.ts`, pure) returns `{kind: "blank"}`, `{kind: "columns", count: 2-4}` (frontmatter `view: board`; count = its `##` headings) or `{kind: "rows", rows}` (up to 5 rows from the first non-blank lines after a leading `---` block, each a heading level, checkbox, bullet, quote or text with a width bucket 1-4; fenced code counts as text rows). Output is shapes only, never document text. The dialog asks `templateSkeletonsAction` (`server/template-previews.ts`, `"use server"`, exports only the action) with the card ids once per id (an effect keyed on the id list, not on typing); `templateSkeletonsForUser` (`server/template-previews-data.ts`, no "use server") keeps an id only if `getDocumentAccess(...).canRead` and the document is live, reading just the first 8,000 characters in SQL. Unreadable, deleted, missing or malformed ids are absent from the map (no error), and at most 60 ids are accepted. Until a skeleton arrives, or if it is absent, the card shows the generic lines thumbnail in the same fixed-height box.
- Templates act at creation only; move, duplicate, extension-created documents and the Tasks Inbox never apply one.
- MCP `create_document` (built 2026-12-06, plan slice 3): `planMcpDocumentBody` (`server/folder-templates-data.ts`) decides the body. Folder with a readable template and `markdown` omitted: the body is the template filled by `fillFolderTemplateMacros` (the one fill the web actions share; author from `authorNameForUser`: nickname, else username, never the email; `{{cursor}}` dropped) and the result adds `template: {id, path}` and a `note`. `markdown` supplied (even `""`, a blank document): kept as given, and the result still names the template with a note that documents there normally start from it. No folder, or no template the user can read (`getDocumentAccess`): today's behavior and result shape, nothing hinted. Optional `now` (`YYYY-MM-DDTHH:mm:ss`, no zone) fills the date and time macros; the server's clock otherwise. Result wording lives in `lib/mcp/template-result.ts`; MCP logs and usage records carry none of it.
```

Sharing behavior:

```txt
- Sharing now opens from a modal on the document page instead of the older right-side share panel.
- `shareDocumentAction()` accepts the reusable smart user search field: selected suggestions submit `users.id`, while manual entry falls back to exact username or email lookup.
- The share user picker can prioritize existing friends while still searching all registered users.
- Reusable user-search suggestions only render while the input is focused, so stale suggestion popovers do not cover the share modal after focus moves elsewhere.
- Sharing still checks `canShareDocument()` server-side and stores collaborator relationships by `users.id`, not username/email.
- `shareDocumentAction()` and `shareFolderAction()` return `{ error }` (no such user, already yours) for the dialog to show. Invites, role changes, removals and link changes revalidate the document route without redirecting, so the dialog stays open.
- Collaborators are one line each with a role menu; people who have access through a folder are listed read-only. The owner is not listed, and cannot be removed or downgraded.
- `updateDocumentShareLinkAction()` lets owners enable, disable, or change the access level of one stable copyable link. Modes are off, anyone-viewer, members-viewer, and members-editor.
- "Create" makes an anyone-viewer link; the link's menu changes the mode or turns it off. Turning it on again brings back the same URL.
- `/share/[token]` renders read-only access for anonymous visitors when allowed and emits OpenGraph/Twitter metadata plus `/share/[token]/og` preview images for anonymous-readable links. Signed-in Vault members opening a members-editor link are redirected into `/docs/[docId]?share=...`, where saves and collaboration room access are authorized by the share link instead of a permanent permission row. Sign-in-only viewer links keep generic metadata to avoid leaking private document titles/snippets.
```

Current routes:

| Route | Status | Purpose |
|---|---|---|
| `/` | Implemented | Public landing page. Open Vault goes to `/workspace`, Docs to `/docs`. |
| `/login` | Implemented | Shares the homepage header on the web, with GitHub and Google sign-in. The desktop app shows a single browser sign-in button and its own title bar. |
| `/api/auth/[...nextauth]` | Implemented | Auth.js handlers |
| `/api/health` | Implemented | App and database health check |
| `/healthz` | Implemented | App-only lightweight health check |
| `/dashboard` | Redirect | Forwards to `/workspace`, which requires sign-in |
| `/dashboard/friends` | Implemented | Friend request and friend list page |
| `/dashboard/settings` | Implemented | Account/settings page |
| `/docs/[docId]` | Implemented | Protected document editor/viewer |
| `/public/[slug]` | Implemented | Public read-only document page |
| `/share/[token]` | Implemented | Copyable document share-link route |

Known document caveats:

```txt
-
```

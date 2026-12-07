# Folder Templates and Macros Plan

> **State, 2026-12-06:** In progress. Slices 1 to 4 and the shared-folder
> follow-ups shipped on 2026-12-06 after a green first Playwright pass;
> what is left is the rest of the browser check (row 5). The "Open steps"
> table is the only record of progress.

## 1. Goal

A folder can carry a template that new documents made in it start from, so
that, for example, every recipe made under `Food` opens with a link back to
the `Food` hub page. Templates also gain richer placeholders ("macros"): date
formats, date offsets, folder and author names, and a caret position.

This extends the template system that already exists
(`lib/document-templates.ts`, `components/workspace/NewDocumentDialog.tsx`,
`createDocumentFromTemplateAction`): built-in templates, "your templates" (the
documents in a folder named `Templates`), and the placeholders `{{title}}`,
`{{date}}`, `{{time}}`, `{{weekday}}`. None of that changes.

## 2. Decisions (the user, 2026-12-06)

- **The marker is a document titled `.template`** (trimmed, any case) filed in
  the folder. No schema column: the name is the marker, as with hidden dot
  folders (plan 30), so a person edits it in the normal editor and an agent
  finds it by path.
- **Nearest wins.** A new document in folder F uses the `.template` in F, else
  in F's parent, and so on up, the same inheritance as folder default tags. A
  `.template` at the vault root (no folder) is not a folder template and
  applies to nothing.
- **Where it applies:**
  - The New document dialog: a "From this folder" group, first, whose card
    says it is the folder's template. It is preselected, and follows the
    Folder dropdown until the user picks a template themselves.
  - `[[link]]` → "Create …": applied automatically, since the new document is
    filed beside the linking one.
  - MCP `create_document`: applied when `markdown` is omitted. When a body is
    supplied it is left alone and the result names the folder template, so the
    agent can conform.
  - Not on move, duplicate, extension-created documents or the Tasks Inbox.
    Templates act at creation only and never touch existing documents.
- **One template per document.** Choosing another template in the dialog
  replaces the folder template; bodies and frontmatter are never merged.
- **Dot documents are hidden.** A document whose title starts with `.` is left
  out of the quick surfaces (Recent on the new tab page, the new tab search,
  the Ctrl+K search) and out of task listings (the Tasks panel, the agenda,
  `scope=all` task blocks, the tasks agent actions), so a `- [ ]` in a template
  is not a task. It stays in the Files panel, the Search panel and every MCP
  document tool.
- **Macros** (slice 2), all filled at creation, in the creator's local time:
  - `{{date}}`, `{{time}}`, `{{weekday}}`, `{{title}}` keep their meaning.
  - `{{date:FORMAT}}` and `{{time:FORMAT}}` with Moment-style tokens: `YYYY`
    `YY` `MMMM` `MMM` `MM` `M` `DD` `D` `dddd` `ddd` `HH` `H` `hh` `h` `mm`
    `ss` `A` `a`, and `[text]` for a literal. English names.
  - Offsets: `{{date+1d}}`, `{{date-2w:dddd, MMM D}}`; units `d`, `w`, `M`,
    `y`.
  - `{{folder}}` (the name of the folder the document is created in, empty at
    the root), `{{folderPath}}`, `{{author}}` (the creator's display name).
  - `{{cursor}}`: where the caret is placed when the new document opens. The
    marker is removed from the text; only the first one counts.
  - Names are case-insensitive. An unknown `{{…}}` stays as written. No
    scripting.
- **Authoring.** A folder's context menu has "Edit folder template", which
  opens that folder's own `.template`, creating an empty one first if needed.
- **Shared folders take part** (the user, 2026-12-06, answering what was §6).
  The dialog offers the shared folders the user edits, and their templates. A
  shared folder the user edits has a menu with "New document" and "Edit folder
  template". And a template is found by walking up only through folders the
  creator can see, on the server as in the dialog: one above an unseen folder
  never applies, even if it is shared with them directly.

## 3. Design notes

- **Resolution is one pure function** in `lib/` (nearest ancestor's
  `.template`), used by the dialog on the client and by the server paths.
  Where a folder holds two `.template` documents, the one with the lowest id
  wins, so client and server agree.
- **The dialog needs no new server path**: it passes the template as
  `doc:<id>`, which `createDocumentFromTemplateAction` already permission-checks
  (`getDocumentAccess(...).canRead`).
- **Server-side resolution** (link-create, MCP) walks up through the folders
  the creator can see (`listAccessibleFoldersForUser`), the same folders the
  dialog is given, and takes the nearest `.template` the creator can read,
  checked through `getDocumentAccess`. A template the creator cannot read is
  skipped, never reported.
- **The clock.** The server's clock is not the creator's. Today the client
  sends pre-formatted `date`, `time` and `weekday`. With formats (slice 2) it
  sends one local wall-clock timestamp (`YYYY-MM-DDTHH:mm:ss`, no zone) and the
  server formats from those components. No timezone is stored for users, so
  MCP `create_document` takes an optional `now` in the same form and otherwise
  uses the server's time.
- **`{{cursor}}`.** The fill returns the caret offset alongside the text. The
  create action returns it; the dialog hands it to the editor once (a one-shot
  keyed by document id), and the editor places the caret after the document's
  text has loaded. Paths that do not open the document (link-create, MCP) just
  drop the marker.
- **Thumbnails** (slice 4). A true render at thumbnail size is illegible and
  would pull the Markdown renderer into the dialog. Instead draw a skeleton
  from the template's first lines (heading: thick bar; checkbox: box and bar;
  list: dot and bar; board: columns), from a permission-checked action that
  returns shapes, never text. It also serves "Your templates".

## 4. Parked

- `{{prompt:Label}}`: fields in the dialog that fill the template.
- A default title supplied by the template (its own title must stay
  `.template`).
- Several templates per folder (a hidden `.templates/` subfolder would fit).
- Composition: adding the folder template's frontmatter or header to another
  chosen template. Decided against for now (§2).

## 5. Open steps

| Slice | State | What |
|---|---|---|
| 1. Folder templates | Built 2026-12-06, not yet clicked through (row 5) | Pure resolver; "From this folder" group in the dialog with preselection; link-create applies it; dot documents hidden from quick surfaces and task listings; "Edit folder template" in the owned-folder menu; unit and Postgres tests; reference docs. The user guide is `content/docs/getting-started/templates.md` (written with slice 2). Added the same day: the dialog also receives shared folders and documents (editor-role ones can be chosen; all visible ones count for the lookup), shared folders an editor can add to have a menu with "New document" and "Edit folder template", and the server walks only visible folders (Postgres test updated) |
| 2. Macros | Built 2026-12-06, caret placement not yet clicked through (row 5) | `lib/template-macros.ts` (pure, unit-tested) with every §2 macro; `now` (`YYYY-MM-DDTHH:mm:ss`, zod regex + real-date check) replaces `date`/`time`/`weekday` in both create actions; `{{folder}}`/`{{folderPath}}` from the creator's visible folders (Postgres test), `{{author}}` = nickname, else username, else empty (never the email: it is written into text that may be shared); `{{cursor}}` returned as `caret` and handed to the editor by `lib/new-document-caret.ts`; user guide `content/docs/getting-started/templates.md`. Details settled here: one offset per macro (1-4 digits), offsets and formats only on `date`/`time`; the caret is placed only while the document's length is unchanged, and moves out of hidden frontmatter to the body start in Live mode; a board drops it |
| 3. MCP | Built 2026-12-06 | `create_document` applies the filled folder template when `markdown` is omitted, names it (id, path, note) when a body is supplied, takes optional `now`; `planMcpDocumentBody` and the shared `fillFolderTemplateMacros` in `server/folder-templates-data.ts`; tool description, `lib/mcp/instructions.ts`, user guide note; Postgres tests. The tool handler is type-checked only |
| 4. Skeleton thumbnails | Built 2026-12-06, not yet clicked through (row 5) | `lib/template-skeleton.ts` (pure, unit-tested), `templateSkeletonsAction` over `templateSkeletonsForUser` (Postgres-tested owner/reader/stranger), dialog fetches once per card id with an effect and draws rows or columns, generic lines until then. Shapes only; no text reaches the client |
| 6. Macro autocomplete | Shipped 2026-12-07 | Typing `{{` in a template document opens the editor's menu with every macro, offset units and formats, each with a live preview (`components/markdown/template-macro-completions.ts`, `docs/reference/editor.md`); unit-tested, and the fourth test in `e2e/folder-templates.spec.ts` passes. Left: a look at the menu by hand |
| 5. Browser check | Partly done 2026-12-06 | Automated so far (`e2e/folder-templates.spec.ts`, desktop, with collab): the picker inside the dialog, an inherited folder template preselected, macros and the `{{cursor}}` caret in the created document, the Files "Move to…" dialog, and the media library's. Still to click through in a running app (the items above are in the list too, for a human look): dialog preselection and folder switching, link-create, the folder menu item, a phone-width dialog; as an editor of a shared folder: "New document" from it opens with it chosen and offers the owner's template, its menu has "Edit folder template", and a viewer-role folder has no menu; macros in a created document and the `{{cursor}}` caret (focus, scroll, with and without the collab server); skeleton thumbnails (board, checklist, heading-led, empty; no height jump; no refetch while typing a title); MCP `create_document` with and without `markdown` from a real client. The folder picker (`docs/reference/workspace-ui.md`): the popover opening above the dialog and closing on Escape and outside click without closing the dialog, arrow keys and Enter, search and highlights, the Files "Move to…" dialog, the Tasks filter, the media library's "Move to…" (and `e2e/media-library.spec.ts`), a `folder` extension setting, and a phone |

/**
 * The MCP `instructions` string: clients add it to the agent's context on
 * connect, so it is the one place to teach the workflow across tools. Keep it
 * short — it is paid for in every conversation — and name only tools that
 * exist.
 */
export const vaultMcpInstructions = `Vault is the user's personal notes and documents app. Documents are Markdown, organized in folders, and may be shared between users.

Knowledge base:
- A folder named \`.kb\`, when the user has one, is their shared knowledge base for agents: who they are, their projects, decisions and preferences. Before a task that depends on such context, call get_context first with a short description of the task; it returns the rules, the index and the most relevant notes. Follow links from there with read_document, and write durable facts you learn back the way the rules say.

Finding things:
- Documents are addressed by id; every listing also gives a \`path\` (folder path + title, e.g. "Courses/CS101/Todo"). Several documents can share a title in different folders, so reason with paths, not titles alone.
- When a request names a place ("my CS101 todo", "work notes"), start with list_folders, then search_documents or list_documents with \`folder\` set. Folder arguments take an id or a path.
- A document named \`.template\` in a folder is that folder's template for new documents (nested folders inherit it). create_document starts from it when you omit \`markdown\`; when you supply \`markdown\` it names the template so you can read it and follow its structure.
- search_documents is ranked: query words match whole words and word starts in title, aliases, summary, tags, folder path, headings and body, and partial matches come lower with the terms each missed. Use get_outline and read_document (by heading or line range) to read large documents in parts; both also return the document's links and backlinks.
- An embed \`![[asset:<id>|…]]\` in a document is an uploaded file; read_asset shows you the image.

Editing:
- Read before editing. edit_document takes exact, unique old_string anchors and never needs the whole document; append_to_document and insert_at_heading need no anchors. Edits merge live with anyone else editing.
- update_document changes the title and frontmatter properties (tags, summary, status, project, aliases), not the body.
- Agent edits create restore points; list_versions / restore_version undo them. delete_document moves a document to the Bin (list_deleted_documents, restore_document).
- Visuals: a \`\`\`mermaid, \`\`\`svg or \`\`\`html render fence is drawn in place. Use mermaid for diagrams, svg for charts, html for layouts and interactive pieces, and plain Markdown where it does the job. Call get_visual_guide before the first one: use the theme variables, give every svg a viewBox, and load nothing from elsewhere (no CDN scripts or libraries). You cannot see the result, so fix any \`visualWarnings\` a write returns.
- Styling: CSS snippets restyle the documents they are attached to, for everyone who reads them; read_document lists a document's snippets. Call get_snippet_guide before writing CSS, and put document-wide font, colour and line height on \`:scope\`. create_snippet and update_snippet return the compiler's diagnostics: fix warnings (dropped rules) and heed info notes (rules that will not show in Live mode); set_document_snippets attaches, detaches and orders them (owner only). Snippets are never deleted by agents: detach instead.

Extensions:
- Optional features (tasks, calendars, calculations, dictionary, stickers, kitchen) expose actions through list_extension_actions and run_extension_action. Call list_extension_actions first for ids and input schemas. If a needed extension is listed under disabledExtensions, ask the user to enable it in Settings → Extensions.
- Checklist items ("- [ ] …", with optional :due[YYYY-MM-DD]) are tasks. With the Tasks extension enabled, use vault.tasks.listTasks to find them (each comes with its document's folder path; filter with \`folder\`), then setTaskStatus / setTaskDue / setTaskPriority / setTaskRepeat with the task's documentId and ordinal, and addTask (prefer documentId) — rather than editing checkbox text by hand. These need the user's local date as \`today\`.
- Kitchen: each home's pantry is a document with a \`:::pantry\` block, and recipes carry \`:::ingredients\` cards. For "what can I make with X?" call vault.kitchen.cookWith, passing \`kitchen\` when the user says or implies where they are (otherwise it returns every kitchen that has X; pick from the conversation or ask). Come up with dishes from that kitchen's stock yourself, and offer one of the user's saved recipes only when it fits well. For open "what should I make?" questions, start from vault.kitchen.useSoon and vault.kitchen.matchRecipes. Offer missing items through vault.kitchen.addToShoppingList. When the user shares a recipe to keep (a link, a caption, a photo, pasted text), save it with vault.kitchen.saveRecipe rather than create_document; if you cannot open a link, ask for the caption or a screenshot. Change stock with vault.kitchen.adjustStock (one call for a whole batch, such as a receipt) and record a meal with vault.kitchen.cookRecipe (show its preview before \`apply\`), rather than editing pantry lines by hand. Elsewhere an omitted \`kitchen\` means the stored current one; when the user says they are somewhere else, pass it (vault.kitchen.setCurrentKitchen updates the stored one).`;

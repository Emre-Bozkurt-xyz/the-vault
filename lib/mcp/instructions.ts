/**
 * The MCP `instructions` string: clients add it to the agent's context on
 * connect, so it is the one place to teach the workflow across tools.
 *
 * Keep it well under `INSTRUCTIONS_MAX_CHARS`: it is paid for in every
 * conversation, and Claude Code was seen cutting a longer one short (at about
 * 4,100 characters, 2026-12-16). What belongs to one feature goes in its guide,
 * its tool's description or its extension's `agentGuide`. Name only tools that
 * exist.
 */
export const INSTRUCTIONS_MAX_CHARS = 2_800;

export const vaultMcpInstructions = `Vault is the user's notes and documents app: Markdown documents in folders, some of them shared with other people.

- Knowledge base: a root folder named \`.kb\`, when there is one, holds what agents should know about the user: who they are, their projects, decisions and preferences. Before a task that depends on any of that, call get_context with the task in a sentence. Write durable facts you learn back, the way its rules say.
- Finding: a document has an id and a path ("Courses/CS101/Todo"), and tools take either. Titles repeat across folders, so go by path. When a request names a place, start with list_folders; to find by words, search_documents.
- Reading: a long document comes in parts. Read the heading or lines you need rather than all of it. \`![[asset:<id>|…]]\` is an uploaded file; read_asset shows an image.
- Writing: before the first time you write or change a document, read_guide "writing-notes": what makes a note worth having here (skip it if you have read the write-notes skill). Read a document before you edit it. Change text with edit_document and add with append_to_document or insert_at_heading, never by resending a document: someone may be typing in it. Link to a document as [[doc:<id>|Title]]; a path does not work in a link. update_document changes the title, tags and other properties. Your edits can be undone (list_versions, restore_version) and deleted documents wait in the Bin.
- News: people mention, in passing, things their notes keep track of: a permit came, a deadline moved, something was decided or finished. Search for that note. If it is now wrong, offer to update it: name the note and what you would change, and wait for a yes. Talk about their day is not such news, and a search that finds nothing is not worth telling them: in both cases just answer them, with no word about notes.
- New documents: a folder's \`.template\` document is its starting text; create_document uses it when you leave out \`markdown\`.
- Features and syntax: read_guide explains each one (callouts, boards, links, templates and more). Read get_visual_guide before drawing a chart, diagram or layout, and get_snippet_guide before writing CSS. You cannot see the result, so fix any warning a write returns.
- Extensions add actions, for example for tasks, calendars, calculations, definitions, and food and recipes. list_extension_actions shows what the user has and run_extension_action runs one. Prefer them to editing the text they manage: a "- [ ] …" line is a task, and :due[YYYY-MM-DD] after its text puts it on their agenda. If one you need is turned off, ask the user to turn it on in Settings → Extensions.`;

# Agent Knowledge Base Plan (`.kb`)

Started 2026-12-06. Tracker: Phase 31.

## 1. Goal

One knowledge base that every agent the user works with (Claude Code,
claude.ai, Codex, ChatGPT, scheduled tasks) reads and writes, so each starts
with the same context about the user and their projects. Before this, agents
used Vault as a knowledge base only when told to log something.

It is designed for agents first: cheap to enter, easy to traverse by links,
and kept current by the agents themselves. How it reads to a person matters
little.

## 2. Decisions (the user, 2026-12-06)

- It lives in Vault, in a folder named `.kb`, and agents reach it through the
  MCP server. A read-only local mirror of plain Markdown files is the fallback
  if coding agents find MCP too slow; it is not planned.
- Project notes are hubs with pointers to the source of truth (repo docs,
  other notes), never copies of repo docs.
- One trusted pool: every connected agent may read and write all of it. No
  per-client scoping yet.
- Its notes must not crowd Recent on the new tab page or the Ctrl+K palette.
- The rules live in one note, `.kb/README`, which doubles as the skill. No
  per-agent skill file is installed: the MCP `instructions` string points
  every client at it.

## 3. Conventions

The rules agents follow are in the `.kb/README` note in the user's vault, not
in this repo. Vault itself knows only two things:

- **Hidden folders.** A folder whose name starts with `.` is hidden, with
  everything beneath it (`isHiddenFolderName`, `collectHiddenFolderIds` in
  `lib/folder-paths.ts`). Hidden means left out of the quick surfaces only.
  The Files panel, the Search panel and every MCP tool still list it. There
  is no schema column: the name is the marker, so an agent can create a
  hidden folder with `create_folder` and read the convention from the path.
- **The `.kb` name.** `lib/mcp/instructions.ts` tells clients that a `.kb`
  folder, when present, is the knowledge base and how to enter it.

Notes link to each other as `[[doc:<id>|Title]]`, so an agent can call
`read_document` on a link without searching. Each note carries a `summary`
and a `type` in its frontmatter and an `Up:` link to the note that lists it.

## 4. Steps

| Step | State | What |
|---|---|---|
| 1. Pilot content | Done 2026-12-06 | `.kb` created in the user's vault through the MCP tools: README, Index, Capture, a profile, eight project and reference hubs |
| 2. Hidden folders | Implemented 2026-12-06 | Documents in dot folders are left out of new tab Recent, the new tab search and `/api/content/search` (Ctrl+K) |
| 3. MCP onboarding | Implemented 2026-12-06 | A "Knowledge base" paragraph in the MCP `instructions` |
| 4. Links in reads | Not started | `read_document` (or a `get_links` tool) returns outbound links and backlinks with each target's path and summary. `server/backlinks.ts` already computes backlinks for the UI |
| 5. One-call context | Not started | A tool that returns the Index plus the notes most relevant to a described task |
| 6. Gardener | Not started | A scheduled agent that files Capture bullets into their notes, fixes dead links and flags contradictions |
| 7. Better search | Only if needed | See §5 |

## 5. Observations from the pilot

- `search_documents` is a multi-term AND over substrings. "NDA partner" found
  nothing because no note held both words, and "NDA" matched inside
  "Calendar". Summaries and aliases help; ranked or semantic search may be
  needed (step 7).
- Entering costs three calls today (`list_documents`, README, Index). Step 5
  makes it one.
- An MCP edit appears in search at once, so agents can write and then find.

## 6. Open questions

- Do pointers into private repos serve agents with no repo access (claude.ai,
  ChatGPT), or must some hubs hold more inline?
- Do agents write back without being told? Watch during the pilot.
- How does the user review facts an agent marked as inferred?
- Should hidden folders also collapse or hide in the Files panel behind a
  toggle?

# Agent Knowledge Base Plan (`.kb`)

> **State, 2026-12-06:** In progress. Everything is built and deployed; the one
> open step is the last row of the steps table in §4, which is the only record
> of this plan's progress.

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
and a `type` in its frontmatter. Notes do not carry a hand-written link back
to their parent: `read_document` returns backlinks (step 4), and the pilot's
`Up:` lines were removed on 2026-12-06 once it did.

## 4. Steps

| Step | State | What |
|---|---|---|
| 1. Pilot content | Done 2026-12-06 | `.kb` created in the user's vault through the MCP tools: README, Index, Capture, a profile, eight project and reference hubs |
| 2. Hidden folders | Implemented 2026-12-06 | Documents in dot folders are left out of new tab Recent, the new tab search and `/api/content/search` (Ctrl+K) |
| 3. MCP onboarding | Implemented 2026-12-06 | A "Knowledge base" paragraph in the MCP `instructions` |
| 4. Links in reads | Implemented 2026-12-06 | `read_document` and `get_outline` return `links` (outbound, backlinks, unresolved; capped at 30 with true totals; `includeLinks: false` skips it). Pure resolver in `lib/mcp/document-links.ts`, limited to the caller's readable snapshot |
| 5. One-call context | Implemented 2026-12-06 | `get_context` (`lib/mcp/knowledge-base.ts`): README, Index and the notes most relevant to `task`, whole bodies within a `maxChars` budget. Only a root `.kb` folder the caller owns counts |
| 5b. Leaner context | Built 2026-12-17 | `get_context` returns text: the best notes, the first part of one that is too long (before, the best match could be the one left out), the rest by summary or path, the Index's matching lines (whole when nothing matches or no task is given), then the rules |
| 6. Gardener | Running since 2026-12-06 | A cloud scheduled task (Mon and Thu 08:17 America/Toronto, Sonnet, Vault connector only) that follows the `.kb/Gardener runbook` note and reports in `.kb/Gardener log`. It lives outside this repo; its first run found and fixed one missing `Up:` link |
| 7. Better search | Implemented 2026-12-06 | `search_documents` is ranked: whole words and word starts, accent-insensitive, field weights, partial matches listed lower with the terms they missed (`rankDocuments` in `lib/mcp/workspace-index.ts`). Semantic search stays parked |
| 8. Write-back habit | Implemented 2026-12-06 | `update-docs` step 6 and `AGENTS.md` §6: update the project's `.kb` hub when status, focus or a decision changes |
| 9. Project setup pattern | Proposed 2026-12-06 | The notes `.kb/patterns/New project setup` and `Project setup findings`: a lean docs and agent-contract pattern for new projects. Applied to this repo on 2026-12-06 at the user's request (`docs/DECISIONS.md` lists the departures) |
| 10. Confirm in real use | Open | A fresh claude.ai chat calls `get_context` unprompted (seen once, 2026-12-06); agents write a stated preference or decision back without being told (not yet seen) |

## 5. Observations from the pilot

- `search_documents` was a multi-term AND over substrings (fixed in step 7). "NDA partner" found
  nothing because no note held both words, and "NDA" matched inside
  "Calendar". Summaries and aliases help; ranked or semantic search may be
  needed (step 7).
- Entering cost three calls (`list_documents`, README, Index); `get_context`
  makes it one.
- A paragraph in the MCP `instructions` was a weak trigger: a claude.ai chat
  asked "tell me about vault" listed all folders and the newest documents,
  then read the hub, and never read the README or Index. The instructions now
  lead with the knowledge base, and `get_context`'s own description says when
  to call it. Re-tested after the deploy: the same question produced one
  `get_context` call (after a folder listing that the chat's own stale
  claude.ai memory prompted). The response was then reordered to put the
  relevant notes first and the rules last.
- `read_document` now loads the whole readable snapshot to compute backlinks.
  Fine at tens of documents; revisit (a link index) if a vault grows large.
- An MCP edit appears in search at once, so agents can write and then find.

## 6. Open questions

- Do pointers into private repos serve agents with no repo access (claude.ai,
  ChatGPT), or must some hubs hold more inline?
- Do agents write back without being told? Watch during the pilot.
- How does the user review facts an agent marked as inferred?
- Should hidden folders also collapse or hide in the Files panel behind a
  toggle?

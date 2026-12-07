---
name: update-docs
description: >-
  Make the docs true again at the END of a unit of work, after it is verified,
  whenever you changed how the codebase behaves or where the project stands: a
  new or changed feature, extension, route/API, component behavior, DB
  schema/migration, new dependency, a bug fix that alters runtime behavior, a
  decision, a new invariant or known issue, or starting/finishing planned
  work. SKIP entirely for pure questions, code reading, exploration,
  reverted/abandoned work, or trivial cosmetic edits (typos, formatting,
  comments, renames) with no behavioral impact. Stay cheap: each fact has one
  home, so fix only the lines the change made wrong.
---

# Updating the docs

The body of this skill lives at **`.agents/skills/update-docs/SKILL.md`** so that
Codex and other agents share one copy. This file is the Claude Code entry point.

## Decide first: does this change need any doc edit?

**Skip it entirely** — touch no docs, do not read further — when the session was
only: questions, explanations, or reading code; exploration or work that was
reverted/abandoned; cosmetic edits with no behavioral impact (typos, formatting,
comments, pure renames).

**Otherwise**, read `.agents/skills/update-docs/SKILL.md` now and follow it.

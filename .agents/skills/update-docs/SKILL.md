---
name: update-docs
description: >-
  Keep the docs/ historical tracker complete by recording meaningful repo
  changes. Invoke at the END of a unit of work, after it is verified, whenever
  you changed how the codebase behaves: a new or changed feature, extension,
  route/API, component behavior, DB schema/migration, new dependency, a bug fix
  that alters runtime behavior, a new architectural decision or invariant, or
  starting/finishing a planned phase. Coalesce all related edits from the
  session into ONE entry. SKIP entirely for pure questions, code reading,
  exploration, reverted/abandoned work, or trivial cosmetic edits (typos,
  formatting, comments, renames) with no behavioral impact. Stay cheap: never
  read the whole knowledge file or changelog — append one row and open only the
  specific sections the change actually touched.
---

# Updating the docs tracker

The `docs/` folder records what the codebase is and how it got there. Keep it
true with the **minimum** reading and writing.

## Decide first: does this change deserve an entry?

Decide BEFORE touching any doc.

**Log it** (one consolidated entry at the end of the work) when the session
produced any of:
- a new or changed feature, component behavior, extension, route, or API
- a bug fix that changes runtime behavior (not an internal-only refactor)
- a DB schema / migration change
- a new dependency
- a new architectural decision, invariant, or known bug
- the start or completion of a planned phase or a large new initiative

**Skip it entirely** (touch no docs) when the session was only:
- questions, explanations, or reading code
- exploration, or work that was reverted/abandoned
- cosmetic edits with no behavioral impact (typos, formatting, comments, pure
  renames), unless they ride along with a larger change you are already logging
- something already captured by an entry you added earlier this session (then
  extend that row instead of adding another)

When unsure, lean toward one short changelog row. Never spread one unit of work
across several rows.

## The files

- `docs/CHANGELOG.md`: one row per unit of work, oldest first (~300 KB). **Never
  read it whole**; read only the last few rows.
- `docs/project-knowledge.md`: the living map (~230 KB), numbered sections
  `1`-`20`. **Never read it whole**; open only the section you are changing.
- `docs/01_PROGRESS_TRACKER.md`: phase checklists using `[ ] [~] [x] [!]`.
- `docs/NN_<NAME>_PLAN.md`: one per large initiative (sequential number).

## How (the cheap path)

1. **Always: append one row to `docs/CHANGELOG.md`** and set
   `Last updated:` in `project-knowledge.md` §1 to today.
   - Look at the last few rows first (`tail -n 5 docs/CHANGELOG.md`) to match
     the style and see the latest date.
   - Format (past-tense title, then notes naming the key behavior, files and
     user-visible effect, plus how it was verified):
     ```
     | YYYY-MM-DD | Added/Fixed/Made <thing> | <what changed, where, and the user-visible effect; verification> |
     ```
   - Append at the bottom: new rows go last.

2. **Only if a documented subsystem's behavior changed,** open that one
   numbered section of `project-knowledge.md` and update it (e.g. `5 Database
   State`, `8 Document System`, `9 Editor Implementation`, `14 Deployment`, the
   `3 Repo Structure` file map for new files). Edit just the relevant lines.

3. **If it maps to a tracked phase or task,** tick or add a row in
   `01_PROGRESS_TRACKER.md` (`[~]` → `[x]`, or a new task row under the phase).

4. **When it applies:**
   - A significant decision → a row in §17 Important Decisions Made.
   - A rule the change must keep true → a bullet in §18 invariants.
   - A bug found but not fixed → a row in §16 Known Bugs / Issues.
   - A large new multi-step initiative → create `docs/NN_<NAME>_PLAN.md` with
     the next number, add a tracker phase, a row in §1's status table, and a
     row in `AGENTS.md` §2's plan map.

5. Keep §19 Next Best Tasks and the §1 status table current if your work
   changed what is next or an area's state.

6. **If the project's status, current focus or a decision changed,** update
   Vault's hub note in the user's knowledge base: the note `.kb/projects/Vault`
   in their vault, through the Vault MCP tools (`.kb/README` there has the
   rules). The hub holds a few lines and points back at these docs; never
   copy them into it. If the Vault tools are not available in your session,
   skip this and say so in your summary.

Use absolute dates, never "recently" or "now". Prefer extending existing
sections over adding new ones.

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

Each fact has one home, so a unit of work is recorded once. This is
`AGENTS.md` §6 with the detail. History is git: there is no changelog and no
progress tracker to write to, and nothing is ever added to `docs/archive/`.

## Decide first: does this change need any doc edit?

Decide BEFORE touching any doc.

**Do it** when the session produced any of:
- a new or changed feature, component behavior, extension, route or API
- a bug fix that changes runtime behavior (not an internal-only refactor)
- a DB schema / migration change, or a new dependency
- a decision the user made or agreed to, a new invariant, or a known issue
- the start or completion of planned work

**Skip it entirely** (touch no docs) when the session was only:
- questions, explanations, or reading code
- exploration, or work that was reverted/abandoned
- cosmetic edits with no behavioral impact (typos, formatting, comments, pure
  renames), unless they ride along with a larger change

## The files, and what each is for

| File | Holds | How to edit |
|---|---|---|
| `docs/STATUS.md` | Where the project is: what exists, in flight, next, waiting on the user, known issues | Overwrite the lines your work made wrong. Never append history. Keep it under 120 lines |
| `docs/DECISIONS.md` | Decisions and why | Append one row, at most three sentences. To reverse one, add a row naming it |
| `docs/reference/<area>.md` | How one part of the codebase works now (map in `AGENTS.md` §2) | Open only the file your change touched and edit just those lines |
| `docs/NN_NAME_PLAN.md` | One plan per piece of work longer than a session | The "Open steps" table at its end is the only record of step progress |
| `.kb/projects/Vault` | The hub note in the user's vault, for agents outside the repo | A few lines, through the Vault MCP tools |

## How

1. **`docs/STATUS.md`**: fix every line your work made wrong (an area's state
   in the In flight table, an item in Next, something that no longer waits on
   the user, a known issue found or fixed). Set `Last updated:`. If nothing in
   it is wrong, leave it alone.

2. **`docs/DECISIONS.md`**: one row for each decision the user made or agreed
   to. Not for choices you made alone inside the task; those belong in the
   code or the plan.

3. **Behavior**: only if a documented subsystem's behavior changed, open that
   one file in `docs/reference/` and update it (`database.md` for schema,
   `documents.md`, `editor.md`, `deployment.md`, `invariants.md` for a rule
   the change must keep true, `repo-structure.md` for new files). If a file
   passes about 300 lines, split it by topic and update `AGENTS.md` §2.

4. **Plan**: update the "Open steps" table at the end of the plan. If the
   implementation departed from the plan, update the plan. When the work is
   finished, set the State line under the title to "Done <date>", empty the
   table, and remove the area's row from In flight in `STATUS.md`. Do not
   move the file (code comments cite plan paths).

5. **New work longer than one session**: create `docs/NN_NAME_PLAN.md` with the
   next number (a State line under the title, the goal, decisions, an "Open
   steps" table at the end), add an In flight row to `STATUS.md` and a row to
   `AGENTS.md` §2's plan map.

6. **The hub**: when status, focus, a decision, a live URL or something
   waiting on the user changed, update the note `.kb/projects/Vault` in the
   user's vault through the Vault MCP tools (`get_context` returns it with the
   knowledge base's rules). Edit the line, add its source and date, and set
   `updated:`. The hub points back at these docs; never copy them into it. If
   the Vault tools are not available in your session, skip this and say so.

7. **Summary**: end your message with `Docs: <files you updated>` or
   `Docs: none (<reason>)`.

Use absolute dates, never "recently" or "now".

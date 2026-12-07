# Vault docs

How this folder is laid out (agents: `AGENTS.md` §0 and §6 are the rules).
Each kind of fact has one home.

| Path | What it holds |
|---|---|
| `STATUS.md` | Where the project is: what exists, in flight, next, waiting on the user, known issues. Short; read it whole. |
| `DECISIONS.md` | Every decision and why, oldest first. |
| `reference/` | How each part of the codebase works today, one file per area. `AGENTS.md` §2 maps areas to files. |
| `NN_*_PLAN.md`, `DEN_EMBED_BRIDGE.md` | One plan per piece of work. The first lines give its state; work left is in "Open steps" at its end. |
| `02`-`06` | The original designs (architecture, data model, auth, editor, deployment). Read for intent, never for current behavior. |
| `08_RESUME_NOTES.md` | How to describe Vault on a résumé or portfolio. |
| `CSS_CONTRACT.md` | The standing contract for styling document content. |
| `project-knowledge.md` | A map only: where each section of the old single knowledge file went. |
| `archive/` | Files no longer maintained (old changelog, progress tracker, MVP plan). Not current state. |

History is `git log`. When docs disagree: the code wins for current behavior,
then `reference/`, then the plans.

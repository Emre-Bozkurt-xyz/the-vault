# Vault docs

How to read this folder (agents: `AGENTS.md` §0 is the authoritative version):

| File | What it is |
|---|---|
| `project-knowledge.md` | The map of the codebase as it is today. Large: read §1, §18 and your area's section, never the whole file. |
| `CHANGELOG.md` | One row per unit of work, oldest first. Read the tail. |
| `01_PROGRESS_TRACKER.md` | Phase checklists (`[ ]` `[~]` `[x]` `[!]`). |
| `NN_*_PLAN.md` | One plan per feature area; `AGENTS.md` §2 maps areas to plans. |
| `CSS_CONTRACT.md`, `DEN_EMBED_BRIDGE.md` | Standing contracts. |
| `00`-`08` | The original MVP planning pack (vision, data model, auth, editor, deployment, resume notes). The MVP it describes has shipped; these still explain the foundations. |

When docs disagree: the code wins for current behaviour, then
`project-knowledge.md`, then the plans.

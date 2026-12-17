# Agent Plugin Plan

> **State, 2026-12-17:** Agreed (§9). The server changes (§5) are live
> (`e4cfb87`). The plugin repo is `C:\Things\vault-plugin`, public on GitHub;
> what each app was seen to do is in its `docs/CLIENTS.md`. "Open steps" at the end is
> the only record of progress.

## 1. Goal

One install that makes an agent good at Vault, in Claude, OpenAI (Codex and
ChatGPT) and Google Antigravity. It brings the MCP connection, a small set of
skills, and one hook. It lives in its own public repo; only the server changes
in §5 happen here.

Success is a new user who installs it, signs in once, and in the first
conversation gets something in Vault they would not have known to ask for.

## 2. Who teaches what

The rule that keeps the plugin from going stale: each fact lives in the layer
that changes with it.

| Layer | Owns | Changes |
|---|---|---|
| MCP tool descriptions | What a tool does, its inputs, its errors | Every deploy |
| MCP guides (§5) | Exact syntax: callouts, boards, templates, tasks, visuals, snippet CSS | Every deploy |
| MCP `instructions` | The few lines every client needs, plugin or not | Rarely |
| MCP guides for agents (`content/agents`) | A skill's advice for apps without the plugin, generated from the skill | With the skill |
| Plugin skills | What is possible, what good looks like, which approach fits, when to ask | Per plugin release |
| Plugin hook | What only the local machine knows (which project is open) | Almost never |
| `.kb/README` in a user's vault | That user's own rules; they win over the skills | By the user |

So a skill may say "read the guide on boards first" and "propose the moves
before making them". It may not name a tool, an action id, a parameter or a
block's exact syntax. CI enforces this (§7): snake_case identifiers,
`vault.x.y` ids and fenced `:::` blocks in a skill fail the build.

## 3. What was tested (2026-12-16)

A probe plugin was run against the CLIs on the dev laptop with throwaway config
folders. The docs alone would have given the wrong layout.

| Finding | Consequence |
|---|---|
| Codex 0.178.0 rejects an Agent Plugins **1.1.0** manifest ("missing or invalid plugin.json") and installs the same package at **1.0.0** | Root `plugin.json` and `mcp.json` target 1.0.0 |
| `agy` 1.5.32 reads the open spec only while the `enable-agent-plugins-spec` flags are on | Ship a native `.antigravity-plugin/plugin.json`, which takes precedence, and `mcp_config.json` |
| `agy` reads hooks only from root `hooks.json`; Claude Code and Codex both default to `hooks/hooks.json` | Two hook files, no collision |
| Claude Code needs `.claude-plugin/plugin.json`; `claude plugin validate --strict` passes on the combined folder | One folder serves all three |
| `agy` accepts a GitHub subfolder URL (`/tree/main/plugins/...`) | The plugin can sit in a subfolder, away from tests and tooling |

From the providers' docs, not tested:

- OpenAI's public directory refuses packages that contain hooks, so that
  submission needs a hookless build.
- Codex skips a plugin's hooks until the user trusts them, and asks again when
  a hook script changes. The plugin must be fully useful with no hook.
- Claude's chat app loads skills and the remote MCP server and ignores hooks.
  A top-level `bin/` would block installation there, so there is none.
- Claude Code treats a plugin server and a connector with the same URL as
  duplicates and keeps one, so existing Vault connector users are safe.
- Claude Code skips MCP-calling hooks at session launch, so a hook cannot load
  the knowledge base then.

Found while building (2026-12-17): Codex finds the hooks file only when the
manifest names it, and by default shows the model a skill's name without its
description, so names must carry the meaning. The repo's `npm run seen` records
what reaches a model; it shows the hook, the skill and Vault's tools arriving in
Claude Code and Codex. Not yet seen: Vault's sign-in from any of the three, and
the hook's text in Antigravity.

## 4. The repo

Proposed: `vault-plugin`, public, MIT.

```text
vault-plugin/
├── plugin.config.json            # the one place for name, version, URL, texts
├── scripts/build.mjs             # writes every file marked (gen)
├── scripts/check.mjs             # drift, skill rules, size budgets
├── .claude-plugin/marketplace.json      (gen)
├── .agents/plugins/marketplace.json     (gen, Codex)
├── plugins/vault/
│   ├── plugin.json               (gen, Agent Plugins 1.0.0: Codex, Cursor, Copilot, VS Code)
│   ├── mcp.json                  (gen)
│   ├── .claude-plugin/plugin.json       (gen)
│   ├── .antigravity-plugin/plugin.json  (gen)
│   ├── mcp_config.json           (gen, Antigravity)
│   ├── hooks.json                (gen, Antigravity)
│   ├── hooks/hooks.json          (gen, Claude Code and Codex)
│   ├── hooks/session-start.mjs
│   ├── skills/<name>/SKILL.md    # plain Agent Skills, shared by all
│   ├── assets/icon.png, logo.svg
│   └── README.md
├── evals/
└── AGENTS.md, README.md, CHANGELOG.md, LICENSE
```

Generated files are committed, because every client installs straight from git.
`build.mjs --url http://localhost:3000/api/mcp` makes a development build, and
gives anyone who self-hosts Vault a one-line fork. The URL is not a setting
users fill in: Claude's chat app ignores servers whose URL needs one.

## 5. Server changes (this repo)

Built 2026-12-17. They help every MCP client, plugin or not. How the tools
behave now is in `15_MCP_INTEGRATION_PLAN.md`, "Answers an agent can afford".

1. **Guides over MCP.** `read_guide` lists and serves all 21 guides in
   `content/docs`; agents could reach two. The snippet and visual guides keep
   their own tools, whose descriptions are what make an agent read them.
2. **Tool annotations.** Every tool says whether it only reads, only adds, or
   can replace and remove.
3. **Shorter `instructions`:** 1,905 characters, from 5,185. In a Claude Code
   session on 2026-12-16 the text was cut at about 4,100, so most of the Kitchen
   part never arrived. Feature detail moved to a new SDK field, `agentGuide`,
   sent with that extension's actions.
4. **Smaller answers** (the user's addition, 2026-12-17: no hard limits, but do
   not flood the agent or waste the user's tokens).

## 6. Contents

Since 2026-12-17 advice goes on the server first, as a guide generated from the
skill, because the user mostly works in chats that cannot all take a plugin. The
plugin keeps the original, one-step setup, the hook, and skills by name.

### Skills

Six, each tied to something a person wants. Names avoid generic words because
Antigravity does not prefix them with the plugin's name.

| Skill | Use when | What it teaches |
|---|---|---|
| `take-the-tour` | The user runs it, or just installed | Checks the connection, looks at what they already have, then offers three things worth doing with *their* notes and does one. Codex runs it as its onboarding skill |
| `write-notes` | Creating or reworking a document | Follow the folder's template; a summary that makes the note findable; links over copies; when a table, callout, board or visual earns its place; small edits over rewrites, since others may be typing |
| `organize-notes` | Sorting, filing, tagging, cleaning up | Folders for where, tags for what, properties for state; learn the existing scheme first; show the moves and wait; work in batches |
| `build-knowledge-base` | Setting up or using agent memory | A short interview, then a starter `.kb` with rules and an index; when to read it, what is worth writing back, what never goes in |
| `draw-visuals` | Charts, diagrams, dashboards, document styling | Choosing between plain Markdown, a diagram, a chart and a layout; phone width; both themes; restraint |
| `plan-and-track` | Tasks, boards, calendar, reviews | Turning a vague plan into dated tasks in the right notes; weekly review; when a board beats a list |

Cooking stays out of the first release: Kitchen is an optional extension with
two heavy users. It is the natural seventh skill.

Limits: descriptions total under 600 tokens, since every session pays for them;
each body under 120 lines, with detail in `references/`. Descriptions say
"Vault (vault.ems-place.com)", so that HashiCorp Vault and Obsidian questions do
not trigger them.

### The hook

One, at session start. It reads the folder name and git remote locally and adds
two or three lines: which project is open, that its notes are probably in the
user's Vault knowledge base, and to look there before work that depends on
history. It makes no network call, sends nothing anywhere, and prints nothing
outside a git repo. It needs Node; without it the hook fails and the session
carries on.

This targets a measured weakness. `30_AGENT_KNOWLEDGE_BASE_PLAN.md` §5 found the
server's instructions a weak trigger, and they cannot know which repo is open.

Considered and left out:

- **Fetching context on every prompt.** It would send every prompt, including
  unrelated work, to Vault, and add up to 8,000 characters each time.
- **A stop hook that asks the agent to write back what it learned.** It costs an
  extra turn in every session. Revisit only if evals show the skill and the
  start hook do not produce write-backs.
- **Blocking deletes.** Deletes go to the Bin and edits are versioned;
  annotations (§5) give clients what they need to ask.

## 7. Quality

- **CI on every push:** generated files match the config; skill rules and size
  budgets; `claude plugin validate --strict`; an install into an empty Codex
  home; `agy plugin validate`, ignoring its expected warnings about other
  tools' files.
- **Evals:** each case runs with the plugin and with only its connection to
  Vault (2026-12-17: the eval tool's own baseline drops the connection too, so
  the repo has a runner of its own around it), so it shows what the skills add.
  They run against a local Vault, where
  `MCP_DEV_USER_ID` removes the need to sign in, with seeded scratch data and
  never production. Every skill gets prompts that should and should not trigger
  it. A skill that does not beat no-plugin is cut or rewritten.
- **By hand, each release:** install, sign in, tour and one write, in Claude
  Code, claude.ai, Codex, the Antigravity app and `agy`.
- Every release raises `version`; clients do not update without it.

## 8. Distribution

1. **From GitHub**, working as soon as the repo is public:

   ```text
   claude plugin marketplace add Emre-Bozkurt-xyz/vault-plugin
   claude plugin install vault@ems-place

   codex plugin marketplace add Emre-Bozkurt-xyz/vault-plugin
   codex plugin add vault@ems-place

   agy plugin install https://github.com/Emre-Bozkurt-xyz/vault-plugin/tree/main/plugins/vault
   ```

2. **From Vault:** a "Connect an agent" panel in Settings → Connected apps with
   a tab per client and a copy button, and a user guide.
3. **Public directories, later.** Claude's needs a paid claude.ai plan and a
   review. Antigravity's is a partner form. OpenAI's needs a verified
   identity, domain verification, a hookless package, eight test cases, a video
   and a reviewer login without MFA; Vault only has GitHub and Google sign-in,
   so that last one needs an auth change and a separate decision.

## 9. Questions for the user

The user agreed to all four recommendations on 2026-12-17, then changed the first
the same day.

| # | Question | Recommendation |
|---|---|---|
| 1 | Plugin id. It is permanent: renaming breaks installs | `vault`, so `vault@ems-place` (the user, 2026-12-17; the recommendation was `ems-vault`) |
| 2 | Is one quiet hook enough? | Yes; add others only when evals show a gap |
| 3 | Go ahead with the three server changes in §5? | Yes, before the skills |
| 4 | Public directories now or later? | Later, after using the GitHub install for a while |

## Open steps

`[ ]` not started, `[~]` in progress, `[x]` done.

| State | Step | Done when |
|---|---|---|
| [x] | 0. Answers to §9 | Recorded in `DECISIONS.md` 2026-12-17 |
| [~] | 1. Skeleton repo with build script, MCP config, hook and one stub skill. Public since 2026-12-17 (`github.com/Emre-Bozkurt-xyz/vault-plugin`), CI green, the hook seen in all three apps. Left: sign in to Vault once from each app | Sign-in, a Vault read and the hook each seen working in Claude Code, Codex and Antigravity |
| [x] | 2. Server changes (§5), in this repo | Deployed 2026-12-17 (`e4cfb87`) and used the same day from a Claude Code session on production |
| [~] | 3. `take-the-tour` and `write-notes`, with the eval setup. The evals compare with the connection alone, not with nothing, against a local Vault. `write-notes` is written and measured (2026-12-17); the tour is a draft without cases | Both beat the no-plugin baseline |
| [ ] | 4. The other four skills | Same bar; description budget met |
| [ ] | 5. CI, README, icon, "Connect an agent" panel, user guide | 0.1.0 tagged; installs from GitHub in all three on a clean profile |
| [ ] | 6. Directory submissions | Only if chosen in §9 |

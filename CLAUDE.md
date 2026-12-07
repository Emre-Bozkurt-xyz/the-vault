@AGENTS.md

# CLAUDE.md

The line above imports **`AGENTS.md`, the operating contract for this repo**,
shared by Claude Code, Codex and any other agent: put rules there, not here,
so the two cannot drift. If it did not load, read `AGENTS.md` first (§0 "Start
here"). It is **Vault**, a self-hosted Next.js collaborative Markdown
platform, not Obsidian.

## Claude Code specifics

- **After a push** (AGENTS.md §4): run `bash scripts/watch-deploy.sh` with the
  Bash tool's `run_in_background: true`, then keep working. You are notified
  when it exits; read its output then. Never poll, sleep or block on it.
- **Dev stack** (AGENTS.md §5): start `npm run dev`, `npm run collab` and
  `powershell -NoProfile -File scripts/dev-watchdog.ps1` as background tasks;
  stop them with `scripts/dev-stop.ps1`. Killing the background shell does not
  stop Next on Windows.
- **Skills**: `update-docs` and `create-extension` are surfaced as skills;
  their bodies live in `.agents/skills/<name>/SKILL.md` (edit those, not the
  `.claude/skills/` entry points). Other repo skills are listed in
  `.agents/SKILLS.md`; read the matching `SKILL.md` by hand.
- **Memory**: keep repo rules and facts in `AGENTS.md` or the docs, not in
  private memory, so every agent sees them. Memory is for personal
  preferences the repo should not record.

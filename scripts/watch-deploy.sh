#!/usr/bin/env bash
# Wait for the production deploy of a pushed commit and report how it went.
#
#   scripts/watch-deploy.sh [commit]     # default: HEAD
#
# Meant to run in the background right after `git push`, so work can continue
# while the mini-PC builds. Exit codes: 0 deployed, 1 deploy failed (the failed
# step's log tail is printed), 2 no deploy run appeared (the push touched no
# path in .github/workflows/deploy.yml, or GitHub is slow; check
# `gh run list --workflow deploy.yml`).
set -uo pipefail

sha=$(git rev-parse "${1:-HEAD}") || exit 2
short=${sha:0:7}
workflow=deploy.yml

run_id=""
for _ in $(seq 1 60); do # up to ~5 min for the run to be created (Actions can be slow to queue)
  # Matched here rather than with `--commit`: on 2026-12-02 that filter
  # returned nothing even for runs that existed.
  run_id=$(gh run list --workflow "$workflow" --limit 20 --json databaseId,headSha \
    --jq "map(select(.headSha == \"$sha\")) | .[0].databaseId // empty" 2>/dev/null)
  [ -n "$run_id" ] && break
  sleep 5
done

if [ -z "$run_id" ]; then
  echo "No deploy run for $short after 5 min: the push changed nothing the deploy watches (docs only?), or Actions is slow."
  exit 2
fi

echo "Watching deploy run $run_id for $short..."
gh run watch "$run_id" --exit-status --interval 15 >/dev/null 2>&1
status=$?

gh run view "$run_id" --json conclusion,url \
  --jq '"Deploy " + (.conclusion // "unknown") + ": " + .url'

if [ "$status" -eq 0 ]; then
  gh run view "$run_id" --log 2>/dev/null \
    | grep -E "Vault web is healthy|runner vault-runner up" \
    | sed -E 's/^.*[0-9]Z //' | tail -n 3
else
  echo "--- failed step, last 60 lines ---"
  gh run view "$run_id" --log-failed 2>/dev/null | sed -E 's/^.*[0-9]Z //' | tail -n 60
fi
exit "$status"

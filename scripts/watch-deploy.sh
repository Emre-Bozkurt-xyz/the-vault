#!/usr/bin/env bash
# Wait for the production deploy of a pushed commit and report how it went.
#
#   scripts/watch-deploy.sh [commit]     # default: HEAD
#
# Meant to run in the background right after `git push`, so work can continue
# while the mini-PC builds. Exit codes: 0 deployed, 1 deploy failed (the failed
# step's log tail is printed), 2 no deploy run appeared (the push touched no
# path in .github/workflows/deploy.yml, or GitHub is slow; check
# `gh run list --workflow deploy.yml`), 3 the run's result could not be read
# (GitHub unreachable or the run never finished; the deploy may still be fine).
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
# `gh run watch` only does the waiting. Its exit status is not the verdict: on
# 2026-12-07 it returned non-zero for a run that succeeded (a dropped
# connection looks the same as a failed run), and this script reported a
# failed deploy with an empty log.
gh run watch "$run_id" --interval 15 >/dev/null 2>&1

# The verdict is the run's own conclusion. The watch can end early, so keep
# asking until the run has completed (up to ~20 min more).
conclusion=""
url=""
for _ in $(seq 1 80); do
  state=$(gh run view "$run_id" --json status,conclusion,url \
    --jq '[.status, (.conclusion // ""), .url] | join(" ")' 2>/dev/null)
  if [ "${state%% *}" = "completed" ]; then
    read -r _ conclusion url <<<"$state"
    break
  fi
  sleep 15
done

if [ -z "$conclusion" ]; then
  echo "Could not read the result of deploy run $run_id (GitHub unreachable, or the run is still going after 20 min)."
  echo "Check it: gh run view $run_id"
  exit 3
fi

echo "Deploy $conclusion: $url"

if [ "$conclusion" = "success" ]; then
  gh run view "$run_id" --log 2>/dev/null \
    | grep -E "Vault web is healthy|runner vault-runner up" \
    | sed -E 's/^.*[0-9]Z //' | tail -n 3
  exit 0
fi

echo "--- failed step, last 60 lines ---"
gh run view "$run_id" --log-failed 2>/dev/null | sed -E 's/^.*[0-9]Z //' | tail -n 60
exit 1

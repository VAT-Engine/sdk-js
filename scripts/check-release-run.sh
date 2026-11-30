#!/usr/bin/env bash
set -euo pipefail
jq -er --arg repo "$GITHUB_REPOSITORY" --arg sha "$GITHUB_SHA" '
  select(.path == ".github/workflows/npm-candidate.yml"
    and .event == "workflow_dispatch" and .head_branch == "main"
    and .status == "completed" and .conclusion == "success"
    and .head_sha == $sha and .repository.full_name == $repo and .head_repository.full_name == $repo
    and (.run_attempt | type == "number" and . >= 1 and . == floor))
  | "name=npm-candidates-\(.run_attempt)"
' "$1"

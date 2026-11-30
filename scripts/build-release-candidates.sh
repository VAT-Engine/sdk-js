#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$#" -eq 2
source_commit=$1
[[ "$source_commit" =~ ^[0-9a-f]{40}$ ]]
test "$(git rev-parse "$source_commit^{commit}")" = "$source_commit"
test "$(node --version)" = v26.13.1
test "$(npm --version)" = 11.20.0
archive_dir=$(realpath -m -- "$2")
case "$archive_dir/" in "$PWD/"*) echo 'Use an output directory outside the checkout' >&2; exit 1;; esac
mkdir -p "$archive_dir"
test -z "$(find "$archive_dir" -mindepth 1 -maxdepth 1 -print -quit)"
scratch=$(mktemp -d)
trap 'find "$scratch" -depth -delete' EXIT
umask 022
for copy in first second; do
  mkdir "$scratch/$copy" "$scratch/$copy-archives"
  git archive "$source_commit" | tar -x -C "$scratch/$copy"
  (
    cd "$scratch/$copy"
    npm ci --ignore-scripts --no-audit --no-fund
    npm --prefix packages/durable ci --ignore-scripts --no-audit --no-fund
    npm run check:generated
    node scripts/generate-durable-schema.mjs --check
    npm run build
    node_modules/.bin/tsc -p packages/durable
    node_modules/.bin/tsc -p packages/durable-postgres
    for package in . packages/durable packages/durable-postgres; do
      npm pack "./$package" --ignore-scripts --pack-destination "$scratch/$copy-archives" --silent
    done
    node scripts/verify-release-artifacts.mjs "$scratch/$copy-archives" "$source_commit" --write
  )
done
diff -qr "$scratch/first-archives" "$scratch/second-archives"
cp -- "$scratch/first-archives/"* "$archive_dir/"
node scripts/verify-release-artifacts.mjs "$archive_dir" "$source_commit"

#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "${GITHUB_ACTIONS:-}" = true
test "${GITHUB_EVENT_NAME:-}" = workflow_dispatch
test "${GITHUB_REPOSITORY:-}" = VAT-Engine/sdk-js
test "${GITHUB_REF:-}" = refs/heads/main
test "${GITHUB_REF_PROTECTED:-}" = true
test "${SDK_NPM_PUBLISH_ENABLED:-}" = true
test "${SDK_NPM_RELEASE_COMMIT:-}" = "$GITHUB_SHA"
test -n "${ACTIONS_ID_TOKEN_REQUEST_URL:-}"
test -n "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:-}"
test "$(node --version)" = v26.13.1
test "$(npm --version)" = 11.20.0
unset NODE_AUTH_TOKEN NPM_TOKEN
[[ "$APPROVED_SHA256" =~ ^[0-9a-f]{64}$ && "$APPROVED_SHA512" =~ ^[0-9a-f]{128}$ ]]

archives=$(realpath -e -- "$1")
node scripts/verify-release-artifacts.mjs "$archives" "$GITHUB_SHA"
entry=$(jq -ce --arg key "$RELEASE_PACKAGE" '.[$key] | objects' scripts/npm-release-packages.json)
name=$(jq -r '.name' <<< "$entry")
version=$(jq -r '.version' <<< "$entry")
tag=$(jq -r '.tag' <<< "$entry")
filename=$(jq -r '.filename' <<< "$entry")
archive="$archives/$filename"
registry=https://registry.npmjs.org
escaped=$(jq -nr --arg name "$name" '$name | @uri')
npm_root=$(npm root --global)

check_bytes() {
  printf '%s  %s\n' "$APPROVED_SHA256" "$archive" | sha256sum -c
  printf '%s  %s\n' "$APPROVED_SHA512" "$archive" | sha512sum -c
}
integrity() {
  printf 'sha512-'
  openssl dgst -sha512 -binary "$1" | openssl base64 -A
}
if [[ "$RELEASE_PACKAGE" == durable-postgres ]]; then
  dependency=$(jq -r '.durable.version' scripts/npm-release-packages.json)
  durable_archive=$(jq -r '.durable.filename' scripts/npm-release-packages.json)
  curl -fsS --max-time 25 "$registry/%40vat-engine%2Fdurable/$dependency" |
    jq -e --arg expected "$(integrity "$archives/$durable_archive")" '.dist.integrity == $expected' >/dev/null
fi
check_bytes
expected=$(integrity "$archive")
scratch=$(mktemp -d)
trap 'find "$scratch" -depth -delete' EXIT
response="$scratch/version.json"
status=$(curl --silent --show-error --max-time 25 -o "$response" -w '%{http_code}' "$registry/$escaped/$version")
case "$status" in
  200) jq -e --arg expected "$expected" '.dist.integrity == $expected' "$response" >/dev/null ;;
  404)
    check_bytes
    npm publish "$archive" --ignore-scripts --access public --tag "$tag" --provenance --registry "$registry"
    ;;
  *) printf 'Registry returned HTTP %s. Reconcile the version before retrying.\n' "$status" >&2; exit 1 ;;
esac
curl -fsS --retry 3 --retry-all-errors --retry-max-time 60 --max-time 25 "$registry/$escaped/$version" |
  jq -e --arg expected "$expected" --arg name "$name" --arg version "$version" \
    '.name == $name and .version == $version and .dist.integrity == $expected' >/dev/null
curl -fsS --retry 3 --max-time 25 "$registry/$escaped" |
  jq -e --arg tag "$tag" --arg version "$version" '."dist-tags"[$tag] == $version' >/dev/null
(
  cd "$scratch"
  printf '{"name":"registry-verification","private":true}\n' > package.json
  npm install --ignore-scripts --no-audit --no-fund --registry "$registry" "$name@$version"
  jq -e --arg key "node_modules/$name" --arg expected "$expected" \
    '.packages[$key].integrity == $expected' package-lock.json >/dev/null
  npm audit signatures --json --include-attestations --registry "$registry" > "$scratch/signatures.json"
)
node scripts/verify-release-provenance.mjs "$scratch/signatures.json" "$npm_root" \
  "$name" "$version" "$APPROVED_SHA512" "$GITHUB_SHA"
printf '%s@%s verified with dist-tag %s and integrity %s\n' "$name" "$version" "$tag" "$expected"

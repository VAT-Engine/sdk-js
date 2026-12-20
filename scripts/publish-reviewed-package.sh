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
# Keep the environment secret out of verification subprocesses.
first_direct_token=${SDK_NPM_FIRST_DIRECT_TOKEN:-}
unset NODE_AUTH_TOKEN NPM_TOKEN SDK_NPM_FIRST_DIRECT_TOKEN
test "$(node --version)" = v26.13.1
test "$(npm --version)" = 11.20.0
[[ "$APPROVED_SHA256" =~ ^[0-9a-f]{64}$ && "$APPROVED_SHA512" =~ ^[0-9a-f]{128}$ ]]

entry=$(jq -ce --arg key "$RELEASE_PACKAGE" '.[$key] | objects' scripts/npm-release-packages.json)
name=$(jq -r '.name' <<< "$entry")
version=$(jq -r '.version' <<< "$entry")
tag=$(jq -r '.tag' <<< "$entry")
filename=$(jq -r '.filename' <<< "$entry")
authentication=${SDK_NPM_AUTHENTICATION:-oidc}
case "$authentication" in
  oidc)
    test "${SDK_NPM_FIRST_DIRECT_ENABLED:-}" != true
    unset first_direct_token
    ;;
  first-direct)
    if [[ "${SDK_NPM_FIRST_DIRECT_ENABLED:-}" != true || "$name" != @vat-engine/sdk ||
          "$version" != 0.1.0 || "$tag" != latest ]]; then
      printf 'First-release authentication is restricted to the approved Direct 0.1.0 release.\n' >&2
      exit 1
    fi
    ;;
  *) printf 'Unsupported npm release authentication.\n' >&2; exit 1 ;;
esac
archives=$(realpath -e -- "$1")
node scripts/verify-release-artifacts.mjs "$archives" "$GITHUB_SHA"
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
    if [[ "$authentication" == first-direct ]]; then
      # An existing package must use Trusted Publishing. Check the package as well as the version.
      package_status=$(curl --silent --show-error --max-time 25 -o /dev/null -w '%{http_code}' "$registry/$escaped")
      if [[ "$package_status" != 404 || -z "$first_direct_token" ]]; then
        printf 'First-release authentication requires an absent package and the environment secret.\n' >&2
        exit 1
      fi
      NODE_AUTH_TOKEN="$first_direct_token" npm publish "$archive" --ignore-scripts --access public --tag "$tag" --provenance --registry "$registry"
      unset first_direct_token
    else
      npm publish "$archive" --ignore-scripts --access public --tag "$tag" --provenance --registry "$registry"
    fi
    ;;
  *) printf 'Registry returned HTTP %s. Reconcile the version before retrying.\n' "$status" >&2; exit 1 ;;
esac
# npm can acknowledge publication before the version is available to install.
# Only poll the public registry here. An indexing delay must never trigger another publish.
visibility_deadline=$((SECONDS + 300))
wait_for_registry_record() {
  local url=$1 output=$2 status
  while :; do
    status=$(curl --silent --show-error --max-time 10 -o "$output" -w '%{http_code}' "$url")
    case "$status" in
      200) return ;;
      404)
        if (( SECONDS >= visibility_deadline )); then
          printf 'Registry metadata is still unavailable. Verify the approved version read-only before retrying.\n' >&2
          return 1
        fi
        sleep 5
        ;;
      *) printf 'Registry returned HTTP %s during verification. Reconcile the version before retrying.\n' "$status" >&2; return 1 ;;
    esac
  done
}
wait_for_registry_record "$registry/$escaped/$version" "$response"
jq -e --arg expected "$expected" --arg name "$name" --arg version "$version" \
  '.name == $name and .version == $version and .dist.integrity == $expected' "$response" >/dev/null
wait_for_registry_record "$registry/$escaped" "$scratch/registry-package.json"
jq -e --arg tag "$tag" --arg version "$version" '."dist-tags"[$tag] == $version' "$scratch/registry-package.json" >/dev/null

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

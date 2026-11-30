#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

scratch=$(mktemp -d)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker rm -fv "$container" >/dev/null; fi
  find "$scratch" -depth -delete
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ $# -eq 0 ]]; then
  npm --prefix packages/durable ci --ignore-scripts --no-audit --no-fund
  node scripts/generate-durable-schema.mjs --check
  node_modules/.bin/tsc -p packages/durable
  node_modules/.bin/tsc -p packages/durable-postgres
  npm pack ./packages/durable --ignore-scripts --pack-destination "$scratch" --json > "$scratch/durable-pack.json"
  npm pack ./packages/durable-postgres --ignore-scripts --pack-destination "$scratch" --json > "$scratch/postgres-pack.json"
elif [[ $# -eq 2 && "$1" == --candidate ]]; then
  for kind in durable durable-postgres; do
    file="vat-engine-${kind}-0.1.0-alpha.3.tgz"
    cp -- "$2/$file" "$scratch/"
    label=$kind
    if [[ "$kind" == durable-postgres ]]; then label=postgres; fi
    manifest=$(tar -xOzf "$scratch/$file" package/package.json)
    tar -tzf "$scratch/$file" | jq -Rn --arg filename "$file" --argjson manifest "$manifest" \
      '[{filename: $filename, name: $manifest.name, version: $manifest.version,
         files: [inputs | {path: sub("^package/"; "")}]}]' > "$scratch/$label-pack.json"
  done
else
  echo "Usage: $0 [--candidate archive-directory]" >&2
  exit 2
fi

cp test/durable/{package.json,package-lock.json,postgres.test.mjs,process-enqueue.mjs,worker.test.mjs,operations.test.mjs,process-worker.mjs,process-upgrade.mjs,fixture-wire.mjs,consumer.mts} "$scratch/"
cp contract/durable/v1/cases.json "$scratch/"
(
  cd "$scratch"
  npm ci --ignore-scripts --no-audit --no-fund
  npm install --ignore-scripts --no-audit --no-fund --no-save ./*.tgz
)

# Build the approved JS-10 source independently. Keep its alpha.1 install separate from alpha.2.
baseline=d7ba33cc92c1572fe26228714a32f2a5f52f63c0
mkdir "$scratch/previous-source" "$scratch/previous"
git archive "$baseline" | tar -x -C "$scratch/previous-source"
cp test/durable/{package.json,package-lock.json,process-upgrade.mjs,process-worker.mjs} "$scratch/previous/"
cp contract/durable/v1/cases.json "$scratch/previous/"
(
  cd "$scratch/previous-source"
  npm ci --ignore-scripts --no-audit --no-fund
  npm --prefix packages/durable ci --ignore-scripts --no-audit --no-fund
  node_modules/.bin/tsc -p packages/durable
  node_modules/.bin/tsc -p packages/durable-postgres
  npm pack ./packages/durable --ignore-scripts --pack-destination "$scratch/previous" --json > "$scratch/previous/durable-pack.json"
  npm pack ./packages/durable-postgres --ignore-scripts --pack-destination "$scratch/previous" --json > "$scratch/previous/postgres-pack.json"
)
(
  cd "$scratch/previous"
  npm ci --ignore-scripts --no-audit --no-fund
  npm install --ignore-scripts --no-audit --no-fund --no-save ./*.tgz
)

node_modules/.bin/tsc --strict --exactOptionalPropertyTypes --module NodeNext --target ES2022 --noEmit "$scratch/consumer.mts"
container=$(docker run --detach --publish 127.0.0.1::5432 --env POSTGRES_PASSWORD=integration-only \
  --env POSTGRES_DB=app_durable postgres:18.7-alpine3.24@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71)
port=$(docker port "$container" 5432/tcp)
export DURABLE_TEST_PORT="${port##*:}" DURABLE_TEST_CONTAINER="$container"
cd "$scratch"
node --test --test-timeout 120000 postgres.test.mjs

# The enqueue suite restarts PostgreSQL. Rediscover the ephemeral published port.
port=$(docker port "$container" 5432/tcp)
export DURABLE_TEST_PORT="${port##*:}"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
  -addext subjectAltName=IP:127.0.0.1 -keyout worker-key.pem -out worker-cert.pem 2>/dev/null
NODE_EXTRA_CA_CERTS="$scratch/worker-cert.pem" node --unhandled-rejections=strict --test --test-timeout 120000 worker.test.mjs
NODE_EXTRA_CA_CERTS="$scratch/worker-cert.pem" node --unhandled-rejections=strict --test --test-timeout 120000 operations.test.mjs

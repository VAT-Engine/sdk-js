#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

baseline=885fb8c400a3e82601f71c4d976382abdeabffc0
scratch=$(mktemp -d)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker rm -fv "$container" >/dev/null; fi
  find "$scratch" -depth -delete
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

archives="$scratch/archives"
version=0.1.0-alpha.2
tsc="$scratch/source/node_modules/.bin/tsc"
mkdir "$scratch/consumer"
if [[ $# -eq 2 && "$1" == --candidate ]]; then
  archives=$(realpath -e -- "$2")
  version=0.1.0-alpha.3
  tsc="$PWD/node_modules/.bin/tsc"
else
if [[ $# -gt 1 ]]; then
  echo "Usage: $0 [empty archive directory outside the checkout | --candidate archive-directory]" >&2
  exit 2
fi
if [[ $# -eq 1 ]]; then
  archives=$(realpath -m -- "$1")
  checkout=$(pwd -P)
  if [[ "$archives" == "$checkout" || "$archives" == "$checkout/"* ]]; then
    echo "Choose an archive directory outside this checkout" >&2
    exit 2
  fi
  mkdir -p -- "$archives"
  if [[ -n "$(find "$archives" -mindepth 1 -maxdepth 1 -print -quit)" ]]; then
    echo "Choose an empty archive directory" >&2
    exit 2
  fi
fi
mkdir -p -- "$archives" "$scratch/source" "$scratch/consumer"
git archive "$baseline" | tar -x -C "$scratch/source"
(
  cd "$scratch/source"
  npm ci --ignore-scripts --no-audit --no-fund
  npm --prefix packages/durable ci --ignore-scripts --no-audit --no-fund
  npm run check:generated
  node scripts/generate-durable-schema.mjs --check
  node_modules/.bin/tsc -p packages/durable
  node_modules/.bin/tsc -p packages/durable-postgres
  npm run build
  npm pack --ignore-scripts --pack-destination "$archives" --silent
  npm pack ./packages/durable --ignore-scripts --pack-destination "$archives" --silent
  npm pack ./packages/durable-postgres --ignore-scripts --pack-destination "$archives" --silent
)
(
  cd "$archives"
  sha256sum -c <<'CHECKSUMS'
e0ecfacd050d6a31269756e704bcc60562f23c9f42a2656b86b4bb457c76ec38  vat-engine-sdk-0.1.0-rc.3.tgz
b6db7cc33d2ca05a40ec0715ca3a3c906bc5ada2b009e18619449c163a05941b  vat-engine-durable-0.1.0-alpha.2.tgz
6bdf0f9890ac580467d1799606ff38af1fe67a7a25ee58b453596bd6039c1b87  vat-engine-durable-postgres-0.1.0-alpha.2.tgz
CHECKSUMS
)
fi
cp test/durable/{package.json,package-lock.json,consumer.mts} test/gate-b/{consumer.mjs,pilot.test.mjs} "$scratch/consumer/"
cp contract/durable/v1/cases.json "$scratch/consumer/"
cd "$scratch/consumer"
npm ci --ignore-scripts --no-audit --no-fund
npm install --ignore-scripts --no-audit --no-fund --no-save "$archives"/vat-engine-durable{,-postgres}-"$version".tgz
"$tsc" --strict --exactOptionalPropertyTypes --module NodeNext --target ES2022 --noEmit consumer.mts
container=$(docker run --detach --publish 127.0.0.1::5432 --env POSTGRES_PASSWORD=integration-only \
  --env POSTGRES_DB=app_medium postgres:18.7-alpine3.24@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71)
for ((try=0; try<50; try++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d app_medium --quiet; then break; fi
  sleep 0.1
done
docker exec "$container" createdb -h 127.0.0.1 -U postgres app_long
port=$(docker port "$container" 5432/tcp)
export PILOT_DB_PORT="${port##*:}"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
  -addext subjectAltName=IP:127.0.0.1 -keyout pilot-key.pem -out pilot-cert.pem 2>/dev/null
NODE_EXTRA_CA_CERTS="$scratch/consumer/pilot-cert.pem" node --unhandled-rejections=strict --test --test-timeout 660000 pilot.test.mjs

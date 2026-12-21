#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
: "${HIFUU_IMAGE:?Choose the local image to exercise}"
if (( $# > 1 )); then echo 'Expected at most one deployment directory.' >&2; exit 2; fi
work="$(mktemp -d)"
project="hifuu-compose-${RANDOM}-$$"
root="$work/install"
compose_file=deploy/docker-compose.yml
compose() {
  docker compose --project-name "$project" --env-file "$root/.env" -f "$compose_file" "$@"
}
cleanup() {
  if [[ -f "$root/.env" ]]; then compose down --volumes || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT

mkdir "$root"
if (( $# )); then
  # Exercise the shipped defaults in an empty installation. Never mount a
  # publisher's actual .env or data, even when rechecking an older package.
  compose_file="$root/docker-compose.yml"
  cp "$1/docker-compose.yml" "$compose_file"
  cp "$1/.env.example" "$root/.env"
  unset HIFUU_ENV_FILE HIFUU_DATA_DIR
else
  cp .env.example "$root/.env"
  export HIFUU_ENV_FILE="$root/.env" HIFUU_DATA_DIR="$root/data"
fi

export HIFUU_PORT=0
HIFUU_UID=$(id -u)
HIFUU_GID=$(id -g)
export HIFUU_UID HIFUU_GID
mkdir "$work/backup" "$root/data"
pnpm demo:export --dir "$work/import"
mv "$work/import/avatars" "$work/import/memes" "$root/data/"
compose config --quiet
compose run --rm --no-deps -T -v "$work/import:/import:ro" app \
  node apps/server/dist/db/import-bundle.js --file /import/seed_bundle.json --check
test ! -e "$root/data/gacha.sqlite"
compose run --rm --no-deps -T -v "$work/import:/import:ro" app \
  node apps/server/dist/db/import-bundle.js --file /import/seed_bundle.json
compose up -d --no-build --wait --wait-timeout 90

address="$(compose port app 3000)"
[[ $address = 127.0.0.1:* ]]
curl -fsS --max-time 5 "http://$address/api/ready"
compose run --rm --no-deps -T -v "$work/backup:/backup" app \
  node apps/server/dist/db/backup.js --dir /backup/verified
test -s "$work/backup/verified/gacha.sqlite"
diff -r "$root/data/avatars" "$work/backup/verified/avatars"
diff -r "$root/data/memes" "$work/backup/verified/memes"
test "$(stat -c '%u' "$work/backup/verified/gacha.sqlite")" = "$HIFUU_UID"
echo '[compose] imported, served on loopback and backed up to an external directory'

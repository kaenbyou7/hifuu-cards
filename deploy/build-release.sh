#!/usr/bin/env bash
# Build from a single committed tree. The worktree and its ignored inputs never
# enter the staging directory, the source archive or the Docker build context.
set -euo pipefail
umask 077
case "$*" in
  '') build_image=true ;;
  --source-only) build_image=false ;;
  *) echo 'Usage: build-release.sh [--source-only]' >&2; exit 2 ;;
esac

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
out="$(realpath -m "${HIFUU_OUTPUT_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/hifuu-cards/releases}")"
if [[ "$out/" = "$root/"* ]]; then
  echo 'Choose HIFUU_OUTPUT_DIR outside the source tree.' >&2
  exit 1
fi
cd "$root"
revision="$(git rev-parse --verify HEAD)"
if ! git diff --quiet "$revision" --; then
  echo 'Commit tracked changes before packaging.' >&2
  exit 1
fi
mkdir -p "$out"
temp="$(mktemp -d "$out/.build.XXXXXXXX")"
trap 'rm -rf -- "$temp"' EXIT
stage="$temp/release"
name="hifuu-cards-${revision:0:12}"
source_file="$name.tar.gz"
tree="$temp/$name"
mkdir "$stage"
git archive --format=tar --prefix="$name/" "$revision" | gzip -n > "$stage/$source_file"
# Keep the enclosing directory private, but install readable files in the container.
umask 022
tar -xzf "$stage/$source_file" -C "$temp"
node scripts/check-source.mjs "$tree"
source_hash="$(sha256sum < "$stage/$source_file" | cut -d' ' -f1)"
files=("$source_file")
suffix="source-${source_hash:0:12}"

if $build_image; then
  image_file="hifuu-cards-linux-amd64.tar.zst"
  tag="${IMAGE_TAG:-hifuu-cards:prod}"
  cd "$tree"
  unset INIT_CWD
  echo '[release] checking a fresh checkout'
  pnpm install --frozen-lockfile
  pnpm audit
  pnpm lint
  pnpm typecheck
  pnpm build
  pnpm test

  DOCKER_BUILDKIT=1 docker build --platform linux/amd64 --no-cache-filter system --load \
    --build-arg "HIFUU_REVISION=$revision" --build-arg "HIFUU_SOURCE=$source_hash" \
    --iidfile "$temp/image-id" -f deploy/Dockerfile .
  image="$(docker image inspect "$(cat "$temp/image-id")" --format '{{.Id}}')"
  docker save "$image" | zstd -T0 -8 -o "$stage/$image_file"
  printf '%s\n' "$revision" "$source_hash" "$image" > "$stage/image.manifest"
  cp .env.example LICENSE NOTICE "$stage/"
  # The release ships Compose next to .env and data, one level above deploy/.
  sed -E 's#(HIFUU_(ENV_FILE|DATA_DIR):-)\.\./#\1./#g' deploy/docker-compose.yml > "$stage/docker-compose.yml"
  # Record installed Debian binaries and the corresponding source packages.
  {
    printf 'package\tversion\tarchitecture\tsource\tsource_version\n'
    # shellcheck disable=SC2016 # dpkg-query fields, not shell substitutions
    docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges "$image" \
      dpkg-query -W -f='${binary:Package}\t${Version}\t${Architecture}\t${source:Package}\t${source:Version}\n'
  } > "$stage/debian-packages.tsv"
  files+=("$image_file" image.manifest debian-packages.tsv docker-compose.yml .env.example LICENSE NOTICE)
  suffix="${image:7:12}"
fi

(
  cd "$stage"
  sha256sum -- "${files[@]}" > SHA256SUMS
  sha256sum -c SHA256SUMS
)
if $build_image; then
  zstd -dc "$stage/$image_file" | docker load
  pnpm --filter @hifuu/server exec tsx test/release/image.ts "$stage/image.manifest"
fi

release="$out/$name-$suffix"
if [[ -e "$release" ]]; then
  cmp "$stage/SHA256SUMS" "$release/SHA256SUMS"
  (cd "$release" && sha256sum -c SHA256SUMS)
else
  mv -T -- "$stage" "$release"
fi
if $build_image; then docker tag "$image" "$tag"; fi
printf '[release] %s\n' "$release"

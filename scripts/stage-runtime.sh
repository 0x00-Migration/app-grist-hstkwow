#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
image=${GRIST_RUNTIME_IMAGE:-index.docker.io/gristlabs/grist:1.7.23}

runtime_ready() {
  local dir=$1
  [[ -x "$dir/bin/node" &&
     -f "$dir/grist/_build/stubs/app/server/server.js" &&
     -f "$dir/grist/sandbox/pyodide/pipe.js" &&
     -d "$dir/grist/sandbox/pyodide/_build/packages" &&
     -d "$dir/node_modules" ]]
}

# Older local caches used a different name for the image's top-level dependencies.
if [[ -d runtime/shared_modules && ! -e runtime/node_modules ]]; then
  mv runtime/shared_modules runtime/node_modules
fi

if runtime_ready runtime && [[ -f runtime/image.txt && "$(cat runtime/image.txt)" == "$image" ]]; then
  exit 0
fi

stage=$(mktemp -d ./grist-stage.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT

version=v0.20.6
platform="$(uname -s)_$(uname -m)"
case "$platform" in
  Darwin_arm64) sha=ae30b28498de3e1ac51a37042eab46116ec70d86aa9d10431a1fbde35b9918b9 ;;
  Darwin_x86_64) sha=5c9ad72fff8e92466e6162274fda18a59d16629025c3f1eb43cb3de494cbddc5 ;;
  Linux_aarch64|Linux_arm64)
    platform=Linux_arm64
    sha=fc0515857bc38e4ddd2d37a5ab03fb5959449c7b2d4ad759bcc1174ac0cad91b ;;
  Linux_x86_64) sha=c1d593d01551f2c9a3df5ca0a0be4385a839bd9b86d4a76e18d7b17d16559127 ;;
  *) printf 'Unsupported build host: %s\n' "$platform" >&2; exit 1 ;;
esac

cache="$PWD/node_modules/.cache/grist/$version/$platform"
if [[ ! -x "$cache/crane" ]]; then
  archive="$stage/crane.tar.gz"
  tool="go-containerregistry_$platform.tar.gz"
  printf 'Downloading Crane %s for %s\n' "$version" "$platform"
  curl --fail --show-error --location --connect-timeout 15 --max-time 600 \
    "https://github.com/google/go-containerregistry/releases/download/$version/$tool" \
    -o "$archive"
  printf '%s  %s\n' "$sha" "$archive" | shasum -a 256 -c -
  tar -xf "$archive" -C "$stage" crane
  chmod +x "$stage/crane"
  mkdir -p "$cache"
  mv "$stage/crane" "$cache/crane"
fi

printf 'Preparing Grist Linux x86-64 runtime from %s\n' "$image"
# The Grist image is public. Ignore host Docker credential helpers for this pull.
auth_dir="$PWD/${stage#./}/docker-auth"
mkdir -p "$auth_dir"
printf '%s\n' '{"auths":{}}' > "$auth_dir/config.json"
if ! DOCKER_CONFIG="$auth_dir" "$cache/crane" export --platform linux/amd64 "$image" "$stage/image.tar"; then
  printf 'Could not fetch the Grist image. Check access to the container registry and retry.\n' >&2
  exit 1
fi

mkdir -p "$stage/root" "$stage/runtime/bin"
tar -xf "$stage/image.tar" -C "$stage/root" usr/local/bin/node grist node_modules
mv "$stage/root/usr/local/bin/node" "$stage/runtime/bin/node"
mv "$stage/root/grist" "$stage/runtime/grist"
mv "$stage/root/node_modules" "$stage/runtime/node_modules"
chmod +x "$stage/runtime/bin/node"
if ! runtime_ready "$stage/runtime"; then
  printf 'The Grist image lacks files needed by the runtime.\n' >&2
  exit 1
fi

printf '%s\n' "$image" > "$stage/runtime/image.txt"
rm -rf runtime
mv "$stage/runtime" runtime

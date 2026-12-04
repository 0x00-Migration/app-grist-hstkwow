#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/stage-runtime.sh
if [[ $(uname -s) != Darwin ]]; then
  exec acdev dev "$@"
fi

case "$(uname -m)" in
  arm64) arch=arm64; node_sha=5ed4db0fcf1eaf84d91ad12462631d73bf4576c1377e192d222e48026a902640 ;;
  x86_64) arch=x64; node_sha=5ea50c9d6dea3dfa3abb66b2656f7a4e1c8cef23432b558d45fb538c7b5dedce ;;
  *) echo "Unsupported macOS architecture: $(uname -m)" >&2; exit 1 ;;
esac

node_version=v22.22.0
node_release="node-$node_version-darwin-$arch"
node="$PWD/.grist-dev/$node_release"
if [[ ! -x "$node" ]]; then
  mkdir -p .grist-dev
  tool_stage=$(mktemp -d "$PWD/.grist-dev/node.XXXXXXXX")
  trap 'rm -rf "$tool_stage"' EXIT
  curl -fSL --connect-timeout 15 --max-time 300 \
    "https://nodejs.org/dist/$node_version/$node_release.tar.gz" -o "$tool_stage/node.tar.gz"
  printf '%s  %s\n' "$node_sha" "$tool_stage/node.tar.gz" | shasum -a 256 -c -
  tar -xf "$tool_stage/node.tar.gz" -C "$tool_stage" "$node_release/bin/node"
  mv "$tool_stage/$node_release/bin/node" "$node"
  rm -rf "$tool_stage"
  trap - EXIT
fi
dev_runtime="$PWD/.grist-dev/runtime-$arch"
image=$(cat runtime/image.txt)
if [[ -d "$dev_runtime/shared_modules" && ! -e "$dev_runtime/node_modules" ]]; then
  mv "$dev_runtime/shared_modules" "$dev_runtime/node_modules"
fi
if [[ ! -f "$dev_runtime/image.txt" || "$(cat "$dev_runtime/image.txt")" != "$image" ]]; then
  mkdir -p .grist-dev
  stage=$(mktemp -d "$PWD/.grist-dev/stage.XXXXXXXX")
  trap 'rm -rf "$stage"' EXIT
  sqlite=$("$node" -p 'require("./runtime/grist/node_modules/@gristlabs/sqlite3/package.json").version')
  curl -fSL --connect-timeout 15 --max-time 180 \
    "https://github.com/gristlabs/node-sqlite3/releases/download/v$sqlite/sqlite3-v$sqlite-napi-v6-darwin-$arch.tar.gz" \
    -o "$stage/sqlite.tar.gz"
  cp -cR runtime "$stage/runtime"
  tar -xOf "$stage/sqlite.tar.gz" build/Release/node_sqlite3.node \
    > "$stage/runtime/grist/node_modules/@gristlabs/sqlite3/build/Release/node_sqlite3.node"
  "$node" -e 'require(process.argv[1])' "$stage/runtime/grist/node_modules/@gristlabs/sqlite3"
  rm -rf "$dev_runtime"
  mv "$stage/runtime" "$dev_runtime"
  rm -rf "$stage"
  trap - EXIT
fi

if [[ ${1:-} == --browser ]]; then
  shift
  exec bun scripts/preview.ts "$dev_runtime" "$node" "$@"
fi

bun scripts/prepare-dev-window.ts "$dev_runtime" "$node"
exec acdev dev "$PWD/.grist-dev/dopame/app" --desktop "$PWD/.grist-dev/dopame/desktop" "$@"

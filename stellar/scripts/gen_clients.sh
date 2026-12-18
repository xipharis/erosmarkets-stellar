#!/usr/bin/env bash
# Generate one typed client per contract from the built Wasm into clients/src/gen.
#   stellar/scripts/gen_clients.sh [--check]
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=clients/src/gen
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
mkdir -p "$tmp/gen"
for w in artifacts/wasm/eros_*.wasm; do
  n=$(basename "$w" .wasm)
  clients/node_modules/.bin/stellar-js generate --wasm "$w" --output-dir "$tmp/$n" --contract-name "$n" --overwrite >"$tmp/$n.log" 2>&1 \
    || { cat "$tmp/$n.log"; exit 1; }
  mkdir "$tmp/gen/$n"
  # TypeScript file names in the imports let Node, tsx and the app's bundler load the same files.
  for f in "$tmp/$n"/src/*.ts; do sed -E "s#(from ['\"]\./[a-z]+)\.js#\1.ts#; s/[[:space:]]+\$//" "$f" >"$tmp/gen/$n/$(basename "$f")"; done
  # The generator uses each error enum as a type too, but only declares its value.
  grep -oE '^export const [A-Za-z]*Error = ' "$tmp/gen/$n/types.ts" | awk '{print "export type " $3 " = { message: string };"}' >"$tmp/$n.types" || true
  cat "$tmp/$n.types" >>"$tmp/gen/$n/types.ts"
done
if [ "${1:-}" = "--check" ]; then diff -r "$tmp/gen" "$OUT" >/dev/null && echo "clients up to date" || { echo "clients are stale: run stellar/scripts/gen_clients.sh"; exit 1; }
else mkdir -p "$OUT"; cp -R "$tmp"/gen/. "$OUT/"; echo "wrote $(ls "$OUT" | wc -l | tr -d ' ') clients"; fi

#!/usr/bin/env bash
# Build the contracts to artifacts/wasm and fail if one exceeds the network's Wasm size limit.
#   stellar/scripts/build.sh [package...]     (default: every contract)
set -euo pipefail
cd "$(dirname "$0")/.."
LIMIT=131072 # contractMaxSizeBytes on testnet and mainnet (Protocol 30)
OUT=${OUT:-artifacts/wasm}
mkdir -p "$OUT"
pkgs=("$@")
if [ ${#pkgs[@]} -eq 0 ]; then
  for d in contracts/*/; do pkgs+=("$(basename "$d")"); done
fi
# Each package builds in its own target directory so they can run side by side.
pids=()
for p in "${pkgs[@]}"; do
  CARGO_TARGET_DIR="target/wasm/$p" stellar contract build --package "$p" --out-dir "$OUT" \
    >"$OUT/$p.log" 2>&1 &
  pids+=($!)
done
bad=0
for i in "${!pids[@]}"; do
  p=${pkgs[$i]}
  if ! wait "${pids[$i]}"; then echo "FAILED $p"; tail -30 "$OUT/$p.log"; bad=1; continue; fi
  n=$(wc -c <"$OUT/${p//-/_}.wasm" | tr -d ' ')
  if [ "$n" -gt $LIMIT ]; then echo "TOO BIG $p $n > $LIMIT"; bad=1; else echo "ok $p $n"; fi
done
exit $bad

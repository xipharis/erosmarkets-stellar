#!/usr/bin/env bash
# Run the tests that need other projects' real contracts: AXIS, Chainlink's testnet forwarder and Tholos.
#   scripts/test-external.sh [directory with our built contracts]     (default artifacts/wasm; run scripts/build.sh first)
# AXIS and the forwarder are downloaded from testnet. Tholos comes from the code this deployment installed.
set -euo pipefail
cd "$(dirname "$0")/.."
OURS=$(cd "${1:-artifacts/wasm}" && pwd)
OUT=artifacts/external
mkdir -p "$OUT"
AXIS=$(sed -n "s/.*AXIS_TESTNET = '\([A-Z0-9]*\)'.*/\1/p" clients/src/axis.ts)
fetch() { [ -s "$OUT/$1.wasm" ] || stellar contract fetch --network testnet "${@:2}" --out-file "$OUT/$1.wasm"; }
CRE=$(sed -n "s/.*CRE_FORWARDER = '\([A-Z0-9]*\)'.*/\1/p" clients/ops/jobs/resolver.ts)
THOLOS=$(sed -n "s/.*THOLOS = .*sha256: '\([0-9a-f]*\)'.*/\1/p" clients/ops/deploy.ts)
fetch axis --id "$AXIS"
fetch cre --id "$CRE"
fetch tholos --wasm-hash "$THOLOS"
PWD_OUT=$(cd "$OUT" && pwd)
export EROS_TEST_WASM=$OURS AXIS_TEST_WASM=$PWD_OUT/axis.wasm CRE_TEST_WASM=$PWD_OUT/cre.wasm THOLOS_TEST_WASM=$PWD_OUT/tholos.wasm
cargo test --release -p eros-oracle -p eros-venue -p eros-native -- --ignored

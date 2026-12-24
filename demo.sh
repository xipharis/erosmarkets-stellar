#!/usr/bin/env bash
# Start the app against the contracts already deployed on Stellar testnet: ./demo.sh   (then open http://localhost:3100)
# Needs Node 22.12 or newer. No keys, wallet or configuration: the app has a built-in test wallet and test USDC.
set -euo pipefail
cd "$(dirname "$0")"
PORT=${PORT:-3100}
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' 2>/dev/null \
  || { echo "Node 22.12 or newer is needed (https://nodejs.org)."; exit 1; }
(cd stellar/clients && npm ci --no-audit --no-fund --loglevel=error)
(cd frontend && npm ci --no-audit --no-fund --loglevel=error && npm run build)
echo "Eros Markets on Stellar testnet: http://localhost:$PORT"
cd frontend && exec node_modules/.bin/next start -p "$PORT"

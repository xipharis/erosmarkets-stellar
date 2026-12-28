# Web app

Next.js app for Eros Markets on Stellar testnet. `../demo.sh` installs, builds and starts it.

```sh
npm ci && npm run dev     # http://localhost:3100
npm test                  # unit tests, offline
npm run test:live         # trades on testnet with a throwaway account; EROS_MARKET=<slug> picks the market
```

- **Contracts and markets** come from `src/config/public-manifest.json`, written by `../stellar/clients/ops/manifest.ts`. Before the first signature the app compares each contract's code hash on chain with that file.
- **Wallets** connect through Stellar Wallets Kit. **Passkeys** (`src/lib/stellar/passkey/`) are one more wallet in that list: an OpenZeppelin smart account made with `smart-account-kit`, sent by a throwaway fee account in the browser. The built-in test wallet keeps an unencrypted throwaway key in the browser and signs only for testnet. Neither has a window of its own, so before every signature the app shows what the transaction does, read from the transaction itself, and asks (`src/lib/stellar/signing-review.ts`).
- **Reads** go straight to Stellar RPC, so history reaches back about seven days, the RPC's retention. An optional GraphQL indexer extends it.
- **Settings** are in `.env.example`; all are optional.

`DESIGN.md` describes the visual system.

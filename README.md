# Eros Markets on Stellar

Trade an event's probability with leverage. Every question ("will X happen by Y?") has two connected markets:

- **YES and NO tokens** trade on the [AXIS](https://axis.markets) order book. A pair always costs 1 USDC and the right side pays 1 USDC.
- **A perpetual on the same event** lets a trader go long or short the probability with less than full collateral, up to 5×.

The perpetual is priced from the event's own YES market on AXIS, so no outside price feed is needed, and a three-layer oracle decides only the final YES, NO or INVALID.

**For whom:** traders with a view on an event who want size without locking the full payout, and holders of YES or NO tokens who want to hedge. Existing prediction markets need 100% collateral; ordinary perps have no safe way to treat a price that jumps to 0 or 1. Here margin grows as the end approaches, and the reserve always covers both outcomes.

> Stellar **testnet** only. Test money, unaudited contracts, dummy questions. See [what is real and what is not](#what-is-real-and-what-is-not).

## Start the demo

```sh
./demo.sh        # needs Node 22.12+; then open http://localhost:3100
```

No keys or configuration. Choose **Test wallet (no install)** or any Stellar wallet, get test USDC in one click, and trade against the contracts already on testnet. Prices move only while an operator runs; see [the runbook](docs/RUNBOOK.md).

## How it works

```
 wallet ──► app (frontend/) ──► Soroban contracts (stellar/contracts/) ◄── AXIS order book
                                   ▲              ▲
          operator (stellar/clients/ops/)     Tholos disputes
          prices · market maker · upkeep · liquidation · oracle layers 1 and 2
```

| Layer | Decides when | How |
|---|---|---|
| 1. Data feed | The source has a clear answer | Chainlink CRE report through the CRE forwarder, plus signatures from pinned reporters |
| 2. AI panel | The feed is missing or unclear | Three different models read the same saved evidence; until calibrated, a human committee always reviews |
| 3. Dispute | Someone disagrees | Anyone posts a USDC bond against the proposal; [Tholos](https://github.com/drydocs/tholos) resolvers vote |

If nothing resolves in time, the market settles INVALID at its last fair price instead of waiting forever.

Stellar features used: Soroban on Protocol 30, AXIS for spot, Circle's testnet USDC, Stellar Wallets Kit, the CRE forwarder, Tholos, and contract-paid rent renewed by the operator.

## Contracts on testnet

| Contract | Role | Address |
|---|---|---|
| `eros-vault` | custody of every market's money and state | [`CDQGAFZDFV4IWZ4NLOA3FE2NRYCE3MTOO7EZVC2VYORM7OKV2CLAS5N4`](https://stellar.expert/explorer/testnet/contract/CDQGAFZDFV4IWZ4NLOA3FE2NRYCE3MTOO7EZVC2VYORM7OKV2CLAS5N4) |
| `eros-engine` | listing, hourly epochs, halt, settlement | [`CBG6E75B3WGCK4ZIYS365G27SK4KF43OHPWD5NGKVL7J37NSYHCNINMF`](https://stellar.expert/explorer/testnet/contract/CBG6E75B3WGCK4ZIYS365G27SK4KF43OHPWD5NGKVL7J37NSYHCNINMF) |
| `eros-trade` | order book and orders | [`CDEIHNWZNCJRNTE5MKWUARXQEQSB2WST5DXP7Q5BTWECLYDGRS3VDJIK`](https://stellar.expert/explorer/testnet/contract/CDEIHNWZNCJRNTE5MKWUARXQEQSB2WST5DXP7Q5BTWECLYDGRS3VDJIK) |
| `eros-account` | deposits, claims, signed index prices | [`CBITESAYZKXRRADXTR2XKID6UMDGIFYJ3S3OSD4NN7F3SM5J3DP2AWOX`](https://stellar.expert/explorer/testnet/contract/CBITESAYZKXRRADXTR2XKID6UMDGIFYJ3S3OSD4NN7F3SM5J3DP2AWOX) |
| `eros-keeper` | liquidation | [`CA4ECQJUFYMAOPLUHIPTJXOLMLUJSOANEOXLIJBQSQDPCXQBYRWYP454`](https://stellar.expert/explorer/testnet/contract/CA4ECQJUFYMAOPLUHIPTJXOLMLUJSOANEOXLIJBQSQDPCXQBYRWYP454) |
| `eros-lens` | read-only views and previews | [`CC6KCP2E6KGX5NDCW6XN5T7TRSOUCMHIFGCNFYMKTUCMFFUAERW5UEJ2`](https://stellar.expert/explorer/testnet/contract/CC6KCP2E6KGX5NDCW6XN5T7TRSOUCMHIFGCNFYMKTUCMFFUAERW5UEJ2) |
| `eros-native` | YES/NO tokens | [`CDS32JRHGTWALZFYSFVKEUMCEZHBQXTV32Y5ALM4KZFLKJHALFA7AXNA`](https://stellar.expert/explorer/testnet/contract/CDS32JRHGTWALZFYSFVKEUMCEZHBQXTV32Y5ALM4KZFLKJHALFA7AXNA) |
| `eros-oracle` | listings, evidence and the final answer | [`CBW3AQSEI74LKEZDKHSWW5CRMU63PUHIX7SJ6WHGUJ6QOHD5NI5G7GC4`](https://stellar.expert/explorer/testnet/contract/CBW3AQSEI74LKEZDKHSWW5CRMU63PUHIX7SJ6WHGUJ6QOHD5NI5G7GC4) |
| `eros-venue` | bonded proposals and disputes (Tholos adapter) | [`CCNV26WZG6PZ6QXCUUQBAQ3CRZLA5IM6LLN3YPTHMHG7OCIMFFEIQJQB`](https://stellar.expert/explorer/testnet/contract/CCNV26WZG6PZ6QXCUUQBAQ3CRZLA5IM6LLN3YPTHMHG7OCIMFFEIQJQB) |

Before it asks for a signature, the app checks that each address still runs the reviewed code hash in `frontend/src/config/public-manifest.json`. Deployment transactions are in [`stellar/deployments/`](stellar/deployments).

### Example transactions

From one run of `npm run test:live`, which trades with a new test account through the app's own code:

| Action | Transaction |
|---|---|
| Buy test USDC with test XLM | [`02b973bb…`](https://stellar.expert/explorer/testnet/tx/02b973bb9b402350f96307315a17aba5e4b2ed730d8f9a9691ee59b655fea7b7) |
| Deposit collateral | [`4f1da67a…`](https://stellar.expert/explorer/testnet/tx/4f1da67acba91e378be4bd17528a39125ca9496c68033230756b06a3cda573b9) |
| Open a leveraged position | [`bdf4344e…`](https://stellar.expert/explorer/testnet/tx/bdf4344e66d3bd7e2c1e7580f7a1f3b6944b7e88fafea8143b4c5a9d95d0e31f) |
| Close it | [`c9006742…`](https://stellar.expert/explorer/testnet/tx/c9006742de6a20b438d68f2b117ba3acb55cd2366216729e21bf723408ac84db) |
| Withdraw | [`74b00ee9…`](https://stellar.expert/explorer/testnet/tx/74b00ee914f173af1e3dd5fd57437bd2947b7ef0dd01569f72d5acd656960e44) |
| Redeem YES and NO pairs for USDC | [`36717076…`](https://stellar.expert/explorer/testnet/tx/36717076a98b179e985634d843ba4545c5273cdb542706f3ce8a29ea028bf14c) |

A complete settlement has not yet been demonstrated on these contracts.

## What is real and what is not

| Part | State |
|---|---|
| Trading, margin, liquidation, YES/NO tokens on AXIS | Real contracts and transactions on testnet |
| Questions | Dummies about Stellar's own ledger, used to rehearse |
| Layer 1 | Uses Chainlink's **mock** testnet forwarder, which checks no Chainlink signatures. Our own reporter keys stand in for the network |
| Layer 2 | Real model answers and signatures. Calibration is a placeholder, so it never settles alone |
| Layer 3 | Real Tholos code (unaudited upstream) with **our own** test resolvers |
| Risk settings | A synthetic test profile, not calibrated on market history |
| Operator | One process holding every test key, run by the team. The market maker is ours |
| Audit | None |

## Develop

| Command | What it checks |
|---|---|
| `cd stellar && cargo test --workspace --release` | contracts, risk engine, order book, parity with the baseline scenarios |
| `cd stellar && scripts/build.sh` | builds each contract under the network's 131,072-byte limit |
| `cd stellar && scripts/test-external.sh` | our built contracts against the real AXIS, Chainlink forwarder and Tholos code |
| `reference/check.sh` | the exact-fraction Python model, and that Rust's expected values come from it |
| `cd stellar/clients && npm ci && npm test` | operator rules, AXIS book, signatures |
| `cd oracle && bun install && bun test` | evidence snapshot, feed rules, AI panel |
| `cd frontend && npm ci && npm test && npm run build` | the app |
| `cd frontend && npm run test:live` | the app's own code trading on testnet with a throwaway account |

`stellar/` holds the contracts, clients and operator, `oracle/` the evidence and AI panel, `frontend/` the app, `reference/` the economic model, `docs/spec/` the specification. [Counterpart contracts](docs/counterpart-contracts.md) describe the risk interfaces. Differences from the specification are in [docs/DELTAS.md](docs/DELTAS.md).

Environment variables: the demo needs none. `frontend/.env.example` lists the app's optional ones and `.env.example` the AI panel's three model keys.

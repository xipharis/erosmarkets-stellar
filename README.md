# Eros Markets on Stellar

Trade an event's probability with leverage. Every question ("will X happen by Y?") has two connected markets:

- **YES and NO tokens** trade on the [AXIS](https://axis.markets) order book. A pair always costs 1 USDC and the right side pays 1 USDC.
- **A perpetual on the same event** lets a trader go long or short the probability with less than full collateral, up to 5×.

The perpetual is priced from the event's own YES market on AXIS, so no outside price feed is needed, and a three-layer oracle decides only the final YES, NO or INVALID.

**For whom:** traders with a view on an event who want size without locking the full payout, and holders of YES or NO tokens who want to hedge. Existing prediction markets need 100% collateral; ordinary perps have no safe way to treat a price that jumps to 0 or 1. Here margin grows as the end approaches, and the reserve always covers both outcomes.

> Stellar **testnet** only. Test money and unaudited contracts. See [what is real and what is not](#what-is-real-and-what-is-not).

## Try it

**[eros.markets](https://eros.markets)** is live on Stellar testnet, with an operator that keeps prices moving. To run the app yourself:

```sh
./demo.sh        # needs Node 22.12+; then open http://localhost:3100
```

No keys or configuration. Sign in with a **passkey** (Face ID, fingerprint or device PIN), a built-in test wallet or any Stellar wallet. Get test USDC in one click and trade against the contracts already on testnet. The hosted operator moves the prices for a local app too; see [the runbook](docs/RUNBOOK.md).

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

Stellar features used: Soroban on Protocol 30, AXIS for spot, Circle's testnet USDC, passkey smart accounts, x402 payments, Stellar Wallets Kit, the CRE forwarder, Tholos, and contract-paid rent renewed by the operator.

## Sign in with a passkey

There is no wallet to install and no seed phrase. The account is an [OpenZeppelin smart account](https://docs.openzeppelin.com/stellar-contracts/accounts/smart-account), a contract on Stellar that obeys one passkey, used through the [Smart Account Kit](https://github.com/stellar/smart-account-kit).

- The passkey signs each action itself. Before the prompt opens, the app checks that the request is for this account, for exactly the reviewed action, and expires within minutes.
- A contract cannot send transactions, so a throwaway testnet account in the browser sends them and pays the fees. It has no right to move the user's money.
- The largest order allowed, eight fills at once, uses about 75% of the network's compute limit per transaction with a passkey.

One full run by [a passkey account](https://stellar.expert/explorer/testnet/contract/CAFJQUPYKI6JQQ2NACBLSSDXBY3BAWBPUHVODXGQ2W344CUEHW7OMS3S): deposit [`9871d7c4…`](https://stellar.expert/explorer/testnet/tx/9871d7c4db3e9220bca6ad4de43219b5d8bc31f47c7ea8fec3793612a85c2fe8), buy YES on AXIS [`ff5f3785…`](https://stellar.expert/explorer/testnet/tx/ff5f3785dfdb0ace4d55a2b1cc0f88156d4bafa16cae8a408a319ae5d8903a87), open a leveraged position [`3a53adf1…`](https://stellar.expert/explorer/testnet/tx/3a53adf108b472d96da79e37084bce2c112586bfa86a542f16a2945904fa52b5), close it [`461624a5…`](https://stellar.expert/explorer/testnet/tx/461624a5244421bd31de007e9ac239757f2954a2d1a151c03c505d3ef3d7928c), withdraw [`36f10686…`](https://stellar.expert/explorer/testnet/tx/36f10686848bb203e9f7689e13b24a57ccceca7625880cbedb5e2586fb9074ad).

Losing the passkey loses the account; there is no recovery yet. The smart-account client has not had a full public audit.

## Paid data for AI agents

A trading bot can buy a market's live odds, or the evidence behind a result, for 0.001 test USDC per request. It needs a Stellar account with test USDC, but no sign-up and no API key:

1. `GET /api/agent/markets` lists the markets and prices for free.
2. `GET /api/agent/markets/<slug>/odds` or `/evidence` answers HTTP 402 with the price.
3. The bot signs a USDC transfer and asks again. It gets the data and a receipt naming the Stellar transaction.

Payments use [x402](https://developers.stellar.org/docs/build/agentic-payments/x402) on Stellar testnet. The transfer is submitted only after the data has been read, so a failed read is never charged. Every answer names its ledger, and old prices are marked `stale`.

```sh
cd stellar/clients && npx tsx examples/paid-data.ts http://localhost:3100
```

The example bot makes a throwaway account, stays under a spending cap, and checks the evidence it bought against the contracts. The server needs the two `X402_` settings in `frontend/.env.example`; without them the paid routes answer 503 and the rest of the app works as usual.

Real payments: live odds [`cfdb8235…`](https://stellar.expert/explorer/testnet/tx/cfdb8235aa056ac7e97eb7c7265502519ec1430dd1ff5f5a3df9060598ada77a), evidence for a disputed result [`3b16b796…`](https://stellar.expert/explorer/testnet/tx/3b16b796ad22ed1383f89590c0048c10e64fed7d59c1d9f3bad7c9bd4220f569).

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

### Two complete settlements

Both dummy markets ended on 25 December 2026 and ran from the halt to paid claims. In B we sent a wrong first report on purpose, to show a dispute correcting it.

| Step | A: settled YES | B: disputed, then settled NO |
|---|---|---|
| Trading halts at the scheduled end | [`d5e81ef1…`](https://stellar.expert/explorer/testnet/tx/d5e81ef15e37035c0cb17f37c9da5f74cf6b301a6e29a57cc73b578da0a63079) | [`3b23a952…`](https://stellar.expert/explorer/testnet/tx/3b23a952d8ad25610e800ee03e8b4bd586f920d45e2bd2b63cfea29345942026) |
| Layer 1 reports an answer | [`5db029f7…`](https://stellar.expert/explorer/testnet/tx/5db029f75ae00286f9d64b64c4872c4a82a55dc2e615e768e61e1a63af3403ca) | [`f94ac8a9…`](https://stellar.expert/explorer/testnet/tx/f94ac8a9cb01500309e4ecbb00e631933df85043040b96f69db11b70c6835740) |
| It is posted with a USDC bond | [`8d208724…`](https://stellar.expert/explorer/testnet/tx/8d208724efb661ff65dc9ec2f1c902087554e2292a8982ec5f523c57bc1745b3) | [`92adb27f…`](https://stellar.expert/explorer/testnet/tx/92adb27fe4f3edc2e3a4ca5a0d057d9b12db308378bd7840a7536fcde9d0c8e6) |
| Someone disputes it | – | [`d1e51bd7…`](https://stellar.expert/explorer/testnet/tx/d1e51bd73cc6d7b2382d005433cb8b855240f804dc35cfe462a26764ec5f97e1) |
| Resolvers vote and the answer is rejected | – | [`7a32b3e3…`](https://stellar.expert/explorer/testnet/tx/7a32b3e3e4ab70032c0c6919e972c56d89e0fe3abcf5b4c03906b030bf4bb947) |
| The committee proposes the right answer | – | [`b00d2732…`](https://stellar.expert/explorer/testnet/tx/b00d2732c6250fa11697a3c133aec57ac607d63ff3ccf4f6ee33be57df322da1) |
| The answer becomes final | [`4a74220b…`](https://stellar.expert/explorer/testnet/tx/4a74220bb6d65a9a4a4e26df69d638d5e3d6527513f4ac0fedc4331f2117a35a) | [`89742124…`](https://stellar.expert/explorer/testnet/tx/89742124ff58b82883d9bd96a8b4ce24cc0b734ff1b2ce724d79c13ec948b9d7) |
| Payouts are computed and claims open | [`8504a024…`](https://stellar.expert/explorer/testnet/tx/8504a024ed13ed09fc964e6117c827cb9f74baf677d41d59fa0205a3c776d2f7) | [`07cf9839…`](https://stellar.expert/explorer/testnet/tx/07cf98392a41dee0c0b910cd73ffbbe2867e945584f4315106f55c3e6ad55bbe) |
| The market maker claims its perp payout | [`dc85dcb8…`](https://stellar.expert/explorer/testnet/tx/dc85dcb8cd8de994cedfcf889170dc33f00d71668becea4ddd79b0406f9686f8) | [`4edaec7b…`](https://stellar.expert/explorer/testnet/tx/4edaec7bd12453c19b18394d6183684287cd616a578d4f4fa807209a6ef50771) |
| A holder redeems YES and NO tokens | [`d14e4075…`](https://stellar.expert/explorer/testnet/tx/d14e4075bbd3a9355ed714580d3399aaf526470208568d09521d74348cea4881) | [`671ef404…`](https://stellar.expert/explorer/testnet/tx/671ef40424c794305e6bb3aaac637e310d8fda7ac845e4252ec9aae9ba5c6d91) |

The market maker's claims paid 56.71 USDC in A and 60.18 USDC in B, out of 216.30 and 90.00 USDC owed to all perp accounts. The market maker, disputer, committee and resolvers are our own test accounts. The INVALID ending has not been shown on these contracts yet.

## What is real and what is not

| Part | State |
|---|---|
| Trading, margin, liquidation, YES/NO tokens on AXIS | Real contracts and transactions on testnet |
| Questions | Two real ones (US inflation, Bitcoin) with test money. Three dummies about Stellar's own ledger, used to rehearse |
| Layer 1 | Uses Chainlink's **mock** testnet forwarder, which checks no Chainlink signatures. Our own reporter keys stand in for the network |
| Layer 2 | Real model answers and signatures. Calibration is a placeholder, so it never settles alone |
| Layer 3 | Real Tholos code (unaudited upstream) with **our own** test resolvers |
| Risk settings | A synthetic test profile, not calibrated on market history |
| Operator | One process run by the team on Azure. If it stops, prices stop. The server holds six of the 23 test keys ([runbook](docs/RUNBOOK.md#hosting-on-azure)). The market maker is ours |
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

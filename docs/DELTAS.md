# Differences from the specification on Stellar

The economic rules come from [`spec/risk_spec.md`](spec/risk_spec.md). Tests compare the Rust kernel with the Python model (`reference/`) and replay baseline scenarios step by step (`stellar/tests/engine`). Two scenarios explicitly check rejections at Stellar work limits. Items marked **trust** change who is trusted. The owner approved each of them on 2026-12-26, for testnet only.

| Id | Difference | Why |
|---|---|---|
| ST-01 | Rust contracts for Soroban, Protocol 30 | the project runs on Stellar |
| ST-02 | `eros-math`, `eros-book`, `eros-risk` and `eros-oracle-core` keep their rules; `eros-risk` gained one read-only preview, `preview_health_at` | one source of economic truth |
| ST-03 | Contract amounts are six-decimal USDC atoms; only the token transfer uses Stellar's seven decimals | keeps every formula and test value |
| ST-05 | Creating a market also activates its storage | one transaction can do both |
| ST-06 **trust** | Layer 1 accepts a report only from Chainlink's testnet mock forwarder **and** a threshold of our pinned reporter signatures. Production settings refuse the mock | the mock checks no Chainlink signatures |
| ST-07 | Signed messages bind the network id and the contract address (ed25519) | no replay on another network or deployment |
| ST-08 | One vault holds all state; five stateless contracts run the engine and commit in one call. Governance pins them | the engine in one contract is 310 KB, the limit 131 KB |
| ST-09 | In contract builds, 256-bit overflow aborts the transaction instead of returning an error code | size; both roll everything back |
| ST-10 | After activation the reserve grows only through `donate_reserve`, which issues no shares | new shares would dilute existing ones |
| ST-11 **trust** | Layer 3 is Tholos with a fixed bond per window and a pinned resolver set, in place of the dispute service the specification describes | the venue uses Tholos resolvers on Stellar testnet |
| ST-12 **trust** | The hosted operator holds six test keys: `keeper`, `index`, `maker`, `attestor`, `reporter1` and `reporter2`. Whoever controls that server can post prices, spend the market maker's test funds and propose a layer 1 result alone. Only a dispute inside the window, 60 seconds on the current markets, stops a wrong one. Governance, committee and resolver keys stay off the server. It also holds the API keys of the three AI panel models | prices and results without a person's computer |
| ST-13 **trust** | Passkey accounts rely on OpenZeppelin's smart-account code and a shared testnet contract that checks their signatures. The client has had no full public audit, and a lost passkey cannot be recovered. Wallet users are not affected | sign in without a wallet or seed phrase |
| ST-14 **trust** | OpenZeppelin's hosted x402 service checks and sends the payments for agent data. The buyer signs the amount and the receiver, so it cannot redirect one; it can only stop sales or misreport a payment. Income goes to the `lp` test account | no payment server of our own |

Limits that follow from the chain or the test profile:

- A listing lasts at most 2,588,400 seconds (29.96 days) and at least one day.
- One batch places at most 3 orders and fills at most 6.
- Leverage falls as the end approaches and stops 12 hours before it. Measured for 20 claims at 0.50: about 5.0× at 30 days, 4.0× at 14, 2.9× at 7, 1.9× at 3, 1.1× at 1. Larger orders in a thin book get less.
- An index move of more than 0.10 within five minutes stops new leverage until a person clears it.

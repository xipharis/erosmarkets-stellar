# Eros spot market and outcome vault

The primary testnet venue for transferable outcomes is [AXIS](#trade-transferable-outcomes-on-axis-testnet). YES/USDC and NO/USDC trade separately. One `eros-native` root issues the pairs and also hosts the fallback spot book. The two paths have separate balances and backing. An AXIS outage never redirects an order, moves collateral or substitutes a different INDEX.

For the fallback, point the [oracle](../eros-oracle/README.md) at the root initialized with `Init::Vault(governance, oracle, token)`. The oracle calls `create_market` to open both internal books. Trading on the fallback requires a deposit and no additional contracts.

## Run the spot workflow

From `stellar/`, build the optimized contracts and start the local demo.

```sh
scripts/build.sh
EROS_TEST_WASM="$PWD/artifacts/wasm" cargo run -p eros-oracle --example spot_workflow
```

The first run matches three trades and checks six cash payouts for YES, NO and INVALID. It leaves open bids and asks through settlement. Each INVALID holder has an odd number of shares, so the two payouts leave one six-decimal atom in custody. A second run in a fresh host verifies the optional transferable tokens. For engine-backed tokens and leveraged trades, run the following command.

```sh
EROS_TEST_WASM="$PWD/artifacts/wasm" cargo run -p eros-oracle --example market_workflow -- "$PWD/artifacts/wasm" --sets
```

## Spot trading

1. Call `deposit(owner, market_id, atoms)`. Cash and shares use six decimals. A seven-decimal SAC transfers ten base units per atom. The owner authorizes both the deposit and the nested transfer. Use `withdraw` with the same arguments to take out free cash.
2. Call `split_sets(owner, market_id, atoms)` to move cash into backing and credit equal amounts of YES and NO. Until finality, `merge_sets` returns backing for equal amounts of free shares. Use `transfer_shares(owner, receiver, market_id, yes, atoms)` to send free shares before the scheduled halt.
3. Call `place_order(owner, market_id, order)` with a `SpotOrder`. Select the book with `yes` and direction with `is_buy`. Use `kind` 0 for limit, 1 for immediate-or-cancel or 2 for post-only. Each lot in `size` is 1,000 share atoms. The `tick` is 1–999 cash atoms per lot. Funds must cover the entire order at its limit. Matching uses price then time priority at the maker price, without fees. Only the unfilled resting quantity locks cash or shares.
4. Set `expiry_ledger` to the last valid ledger, or zero for no expiry. `max_fills` bounds the number of makers examined, from zero to eight, including expired or stale orders. A remainder that still crosses after this limit drops. The return value is the resting order ID or zero. Each book has 16,383 usable slots.
5. Use `cancel(owner, market_id, yes, order_id)` for a single order or `cancel_all(owner, market_id, yes)` to release all reservations on one book. The latter advances an epoch. Anyone can call `prune(market_id, yes, order_id)` to reclaim an invalidated, expired or halted order. Physical stale orders can block post-only placement until pruned.

`account(market_id, owner)` distinguishes free cash and free shares from the bid and ask reservations on each book. `totals(market_id)` counts all free and reserved cash plus a separate pool of backing. Before resolution each side's total supply equals that backing. Trades preserve both totals.

`best_prices(market_id, yes)` ignores stale orders, scanning up to 24 rows per side. Check `complete` before using the quoted depth and `stale_id` for a prune candidate. `level_orders(market_id, yes, bids, tick, after)` returns up to 24 rows including stale rows marked `current = false`. Start at zero and continue with the last full order ID. Restart if that ID has been removed. Use `order(market_id, yes, order_id)` to look up one order.

At the scheduled timestamp trading stops even if the oracle has yet to record the halt. After the oracle settles, anyone can call `claim(market_id, owner)` once to pay only the owner. The call releases both books' reservations, retires all shares and pays the cash plus the winning shares. For INVALID it pays cash plus `floor((yes_atoms + no_atoms) / 2)`. Failed transfers roll back the claim.

## Optional transferable outcome tokens

For independent SEP-41 issuance the root can also hold a separate, capped backing pool. These tokens can settle through the spot market or the leveraged engine. They have separate balances from the trading books. This path creates two token instances per opted-in market using the same WASM.

1. Initialize a root with `Init::Vault(governance, oracle, token)`. The oracle address is both the registry and the resolution authority. The token is the same collateral contract used by the oracle.
2. For spot, point the oracle factory at this root before listing. For leverage, point it at the engine. The selected target stays fixed in the oracle's record. Each spot listing requires a 50% fallback price and room for the capture grace period. It has zero leveraged open interest and no early monitor.
3. Governance calls `create_outcome_vault(market_id, rules_hash, scheduled_t, issuance_cap)` before the scheduled time. This can precede the listing. The cap is a positive number of six-decimal atoms up to 10³⁰. Each market gets two independent six-decimal SEP-41 contracts at addresses derived from the root, market ID and side. Use the addresses in `vault(market_id)` to identify the tokens. The symbols YES and NO repeat across markets.
4. After listing, anyone can call `bind_market(market_id)` once. The vault reads the trusted oracle's binding and checks the market ID, collateral, rules and scheduled time. Spot also checks its stored listing hash. The selected contract must expose `outcome_state`. No caller supplies a payout source.
5. While issuance is open, call `split(market_id, owner, receiver, atoms)`. One collateral atom buys one YES atom and one NO atom. The owner authorizes the split and the collateral transfer. A seven-decimal SAC moves ten base units per collateral atom. The root checks the balance increase and mints both sides atomically.

## Merge and redeem

Issuance stops at the scheduled time or an earlier halt. Until resolution is synced, `merge(market_id, owner, receiver, atoms)` burns an equal quantity of YES and NO and pays the same quantity of collateral to the receiver. A merge frees space under the cap. Each burn needs holder authorization.

Anyone can call `sync_resolution(market_id)` after the target accepts finality. The first successful call fixes the price. Engine codes 1 and 2 pay NO and YES respectively. Code 3 uses the captured INVALID price, which is 50% for spot. A leveraged INVALID payout waits for price capture.

`view_redeem_value(market_id, yes_atoms, no_atoms)` quotes a redemption. `redeem(market_id, owner, receiver, yes_atoms, no_atoms)` burns the holder's chosen amounts and pays the receiver. With p equal to the YES payout in units of 10¹⁸, the payment is

```text
floor((yes_atoms × p + no_atoms × (10¹⁸ − p)) / 10¹⁸)
```

Combining both sides before rounding preserves a complete set exactly. Separate redemptions can leave rounding residue in custody. Unilateral token burns also leave backing in custody. The root maintains a separate accounting cap for each market. Failed transfers roll back the burns and the accounting change. There is no collateral sweep in this implementation.

## Test scope

```sh
cargo test -p eros-native
EROS_TEST_WASM="$PWD/artifacts/wasm" cargo test -p eros-native
```

The tests check custody against independently summed liabilities, order priority, stale IDs, ledger expiry, rollback, TTL renewal and resource limits on an eight-maker sweep. Two seeded tests each run 12 cases with 24–60 generated actions. One checks cash and shares after each spot action and calculates the expected final payouts. The other tracks token supplies, forfeitures, donations and partial redemptions against a separately calculated liability. Another test interleaves trading claims and token redemptions on the same root.

Unit tests use a registry fixture and synthetic leveraged state. For optional tokens, Rust tests register child contracts at their derived addresses and WASM tests run the actual Soroban child creation call. Wallet and issuer authorizations are simulated. Dedicated tests require the exact authorization tree for deposits, splits and merges. The examples use the real contracts in a local host with synthetic signers. No network transaction is submitted.

## Trade transferable outcomes on AXIS testnet

The [unsigned AXIS client](../../clients/src/axis.ts) builds Stellar operations for a transferable YES or NO token against the vault's own collateral. Its [testnet order book](https://axis.markets/docs/developers/networks/) is `CCS2SLLUZL6NTDK6FJWACLR3ZBO6I6F4C5SUYKF47GHMV576NZS5AXIS`. The separate internal spot book operates on deposited balances. A split in one pool cannot be claimed from the other.

1. Read `config()` and `vault(market_id)` from the same trusted root. Use `axisPair(AXIS_TESTNET, config, vault, 'yes')` or `'no'`. Check the token addresses, binding, halt and current ledger time before submitting. The dummy testnet setup uses Circle testnet USDC.
2. Call `await axisListings(yes, no, sponsor)` for both sides of one vault. It checks the freeze flag and reads the current fee and both markets at one ledger. Each missing pair gets one unsigned `subsidize` call. Check again before retrying. [AXIS also burns XRF on an existing pair](https://axis.markets/docs/developers/contract/markets/). Only submit with explicit sponsor approval.
3. Use `split` to issue the pair or acquire the outcome from an existing holder. An AXIS lot contains 1,000 six-decimal share atoms. The tick counts collateral atoms per lot. At tick 540, buying 500 lots consumes at most 270,000 collateral atoms with the exact approval, or 2,700,000 seven-decimal SAC units. The client follows [AXIS integer pricing](https://axis.markets/docs/developers/contract/pricing/). Fragmented fills can round independently and cause a bounded order to fail.
4. `axisQuote(AXIS_TESTNET_API, pair, order)` requests candidate IDs from the [direct quote endpoint](https://axis.markets/docs/developers/api/rest/). Verify them with `axisVerifiedBook(pair, { ids })`. Buy against the verified asks or sell into the bids, passing their IDs best first as `orders` in `axisTrade`. Keep the user's limit. Use `kind: 'ioc'` for a partial take or `'fok'` for all or nothing. A resting `'limit'` needs a unique u64 nonce per trader across all pairs. An empty maker list posts it directly. `axisOrderId` derives its ID.
5. `approveUntil` is an inclusive ledger sequence. Including it replaces the asset's entire AXIS allowance. Pass `reservedSpend` for other open commitments in the same selling token, including USDC bids across **both** pairs and other markets. Use the token's native units. An earlier bid reserving 2,450,000 USDC units and a new bid costing 2,700,000 units need 5,150,000 units in total. If the current approval already covers both, omit both fields. `axisCancel` leaves the allowance available. `axisRevoke` clears the entire asset allowance for AXIS.
6. Build an unsigned `axisTransaction` with the testnet passphrase. Simulate, inspect the calls and request wallet approval separately. The client caps order expiry at the scheduled halt and transaction time bounds before it. Outside clients can still move transferable tokens or place their own AXIS orders under different terms. Check for an early halt independently when trading a leveraged listing.
7. After settlement, redeem the actual tokens remaining in the wallet. Cancel obsolete orders and review shared allowances.

### Preview a direct take

`axisVerifiedQuote(pair, order)` combines discovery and verification. It accepts `{ ids }` as the third argument or `order.orders` for an existing candidate list, so the same checks work during an API outage. The helper reads every candidate at one ledger and skips the taker's own orders, wrong assets, expired orders, unfunded orders and prices outside the limit. It chooses up to 19 makers in price order. The result reports `sold` and `bought` in each token's base units. A sell uses the exact inverse limit on AXIS. A displayed bid of 0.49 can fall one inverse-price unit short of a sell limit of 0.49.

```ts
const q = await axisVerifiedQuote(pair, order)
if (!q.orders.length || (order.kind === 'fok' && !q.complete)) {
  throw new Error('Insufficient verified liquidity')
}
const take = axisTrade(pair, { ...order, now: q.now.time, orders: q.orders })
```

AXIS rounds each fill separately, even for two orders by one maker. At 0.51, buying 250,001 and 249,999 share units costs **2,550,001** USDC base units. An approval for 2,550,000 rolls back, while an allowance shared with another order lets AXIS spend the extra unit. The helper rejects a preview exceeding this order's budget, including funding for a buy limit's resting remainder. It cannot reserve funds or lock maker terms. Check taker balances, approvals, the simulated transfers and the remaining shared allowance immediately before signing.

### Verified depth and INDEX

`axisVerifiedBook(pair)` reads candidate IDs from `/order` or accepts caller-supplied IDs. Only the ID is taken from each row. A page loop, more than 200 rows or a failed request stops the read. Each unique ID goes through AXIS `order(id)`. A snapshot uses one fresh testnet ledger for order terms, freeze status, pair, token decimals, price cache, remaining storage lifetime, balances, approvals and USDC authorization. The reader retries mixed ledgers twice and rejects snapshots older than 20 seconds or over five seconds ahead of the local clock.

The reader budgets each maker's funds once per selling token, in price order with ID as a tie breaker. Classic USDC trustlines also need room to receive and funds free of classic selling liabilities. The book requires AXIS to be authorized to receive USDC because bids settle through the order book contract. The reader conservatively omits orders whose full remainder exceeds available funding. A smaller fill might still succeed. AXIS [skips a fill that exceeds the remaining budget](https://axis.markets/docs/developers/contract/settlement/). Anyone can move funds after observation, so always simulate again before signing.

`axisIndex(yes, depthNLots, maxSpreadWad)` returns the midpoint of the verified best bid and ask in `midWad`. The deployed [eros-axis-yes-v1 rule](../../clients/src/axis-book.ts) uses `s.priceWad`, the midpoint of the average bids and asks over the requested depth, for the signed observation. These coincide when both best levels cover the depth. For a crossed, too thin, out-of-range or too wide book, `midWad` is null and `s.valid` is false. A zero observation in that case records a gap. Stale or unavailable data throws. Never substitute a previous price or NO liquidity.

**Manipulation risk is high at the dummy settings.** The test listing requires 500 lots on each side, equal to 0.5 YES, and permits a spread of 0.05 USDC. At 0.49/0.51, the bid needs 0.245 USDC and the ask needs 0.5 YES. Splitting 0.5 USDC supplies those shares and leaves the maker 0.5 NO. On an otherwise empty book a single maker can therefore supply both sides with 0.745 USDC of starting collateral plus fees. Funds stay in the wallet until a fill. The spread check gives no independent price anchor. The API can hide competitors, and the test has no independent-maker or minimum-duration requirement. As an example, removing a 0.51 best ask while retaining a 0.52 ask raises the best midpoint by 0.005 at the same bid. Treat this as a testnet signal only.

**Three different expirations.** [AXIS order expiry](https://axis.markets/docs/developers/contract/lifecycle/) uses the ledger timestamp, including the expiry second. An archived order needs restoration even if its timestamp is still live. The four dummy entries read on December 24 had 120,960 ledgers each including their creation ledger. The three-day window applies to the [cached oracle price](https://axis.markets/docs/developers/contract/markets/). If it ages past 72 hours, request `axisRequote` and verify freshness before relying on the book again. AXIS can still fill existing orders when placement fails with 722. The Eros reader declines to publish from a stale cache. Allowances expire independently by ledger number.

### Verify without a funded wallet

From the repository root with Node 22.12+ and the clients dependencies installed, run the local checks. The optional last command queries the public testnet while the labelled dummy listing is open and quoted. It never signs or sends a transaction.

```sh
(cd stellar/clients && ./node_modules/.bin/tsx --test ../contracts/eros-native/tests/axis*.test.mjs test/axis-book.test.ts)
stellar/scripts/build.sh eros-native
cd stellar
stellar contract fetch --id CCS2SLLUZL6NTDK6FJWACLR3ZBO6I6F4C5SUYKF47GHMV576NZS5AXIS --network testnet --out-file target/codex-axis-testnet.wasm
EROS_TEST_WASM="$PWD/artifacts/wasm" AXIS_TEST_WASM="$PWD/target/codex-axis-testnet.wasm" cargo test --locked -p eros-native --lib axis -- --ignored
cd clients && ./node_modules/.bin/tsx ../contracts/eros-native/tests/axis-testnet.mjs
```

The local JavaScript tests script HTTP and RPC responses. Rust tests execute the client's XDR arguments against the downloaded AXIS WASM, native outcome WASMs and a local SAC. Beam reports a synthetic collateral price and simulates tracking without burning XRF. The registry and wallet signatures are simulated. Tests cover skipped makers, partial fills, FOK rollback, freezes, order and approval expiry, cache expiry and renewal, cancellation, backing and INVALID redemptions.

**Testnet XRF.** The live check compares the token in the AXIS oracle's `fee_config` with the [configured testnet issuer](../../clients/src/network.ts). On December 24 the fee was 9,000 seven-decimal units per pair. [Horizon strict receive](https://developers.stellar.org/docs/data/apis/horizon/api-reference/list-strict-receive-payment-paths) quoted 0.0000180 testnet XLM for 0.0018000 XRF across both listings. Quotes change. A sponsor needs the matching XRF trustline, sufficient reserve and a fresh quote before approving any exchange. The check only reads the route.

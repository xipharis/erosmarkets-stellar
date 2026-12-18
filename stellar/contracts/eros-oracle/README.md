# Eros oracle and assertion venue

**Stellar testnet only.** For owner review, ST-06 revises L1 to use the Chainlink CRE receiver. L2 keeps the signed AI panel and committee. ST-11 adds a Tholos adapter to the existing L3 assertion venue. No real market or indexer selection is included. The trading INDEX remains separate and uses native outcome liquidity on AXIS.

**The testnet mock forwarder performs no Chainlink signature check. Anyone can transmit through it.** The receiver requires independent simulation signatures inside the payload. Those key holders can choose the simulated proposal. This is a rehearsal, with no production forwarder or DON attestation. A proposal still needs the bonded assertion and dispute window.

## Run locally

From `stellar/` with the workspace toolchain and Stellar CLI installed, run the native tests, build the two optimized contracts, then rerun the workflows against their WASMs.

```sh
cargo test -p eros-oracle-core -p eros-venue -p eros-oracle --all-features
stellar contract build --package eros-venue --optimize
stellar contract build --package eros-oracle --optimize
EROS_TEST_WASM="$PWD/target/wasm32v1-none/release" cargo test -p eros-oracle -p eros-venue
```

These tests use a small `ResolvableMarket`, a Stellar Asset Contract (SAC), synthetic wallets and real signature verification. The `testnet` feature adds the faucet only. It requires simulation mode on the Stellar test network. The default build omits the faucet.

To run the matched-market demonstration, first build the engine modules into `artifacts/wasm` with the workspace build script. Point `EROS_TEST_WASM` at the directory containing the optimized oracle and venue.

```sh
EROS_TEST_WASM="$PWD/target/wasm32v1-none/release" cargo run -p eros-oracle --example market_workflow -- "$PWD/artifacts/wasm"
```

The example runs the actual vault, account, engine, trade and lens contracts in a local host. It submits signed index observations, matches two accounts, finalizes YES, NO and INVALID, and checks cash claims. Append `--flat` to exercise funded accounts with zero open interest. No RPC, wallet credentials or deployment are needed. Setup and token issuer operations use mocked account authorization. Keeper steps use contract authorization.

For [complete sets](../eros-native/README.md), build `eros-native` into the same directory and append `--sets`. The separate `spot_workflow` example uses the spot target. Both read the market's pinned target, schedule and listing hash through `outcome_binding`.

## Configure a market

Register the [fixed Tholos routes](#st-11-tholos-adapter) before creating listings that use them. Use a separate venue without routes for the local arbiter fallback.

1. Initialize `Venue(arbiter, token, minimum_bond, burned_bond_bps)` and `Oracle(governance, guardian, token, lister, sim_mode)`. All amounts are six-decimal atoms. A seven-decimal SAC moves ten base units per atom. Times are ledger timestamps in seconds.
2. Set the oracle address as both registry and resolution authority in the target. Governance calls `set_factory` with the target implementing `ResolvableMarket`. Each listed market retains its target address. Changes apply to future listings.
3. Configure globals, provider hosts, optional authorization references and validated categories. Set treasury limits and deposit into the Assertion, Watchdog and Reward ledgers as needed. For L1 use `create_cre_trust_set` with the venue, watchdog, workflow IDs, simulation signers, metadata suffix, runner attestor and review committee. Activate the returned set ID. Use distinct keys in strictly increasing byte order in each signer list.
4. The lister submits `create_market(listing, engine)` with `Feed::Source(spec)` or `Feed::None`. The oracle checks the complete pack and reserves the bond at the open-interest cap. It supplies the market identity, token, authorities, monitor, hashes, times and fallback terms in the target listing. Supply the target's governance, index and other economic settings in `engine`. The target returns its listing hash, then creates storage in the same transaction. For leveraged markets, engine governance opens the first trading epoch with `activate_market`.
5. At the scheduled time, call `halt_scheduled`. For a feed, `request_resolution` can also halt after the buffer. Halt pins the trust set, globals, economic halt time and open interest. If a feed times out, call `escalate_to_l2`. The monitor can request an early check only while the target reports a restriction.
6. Deliver an L1 proposal via the pinned forwarder, or submit a panel result or committee review on its own path. For an accepted proposal call `assert_proposal`. After the relevant deadline, `open_after_deadline` enables a proposer to supply their own bond via `propose_permissionless`. A watchdog or a user can dispute before expiry. Call `sync_assertion` to record a dispute and `finalize_market` to apply the venue result. A rejected outcome cannot be proposed again. `void_market` handles the deadline fallback. Submit each market's keeper call independently.

Oracle outcomes are 1 for YES, 2 for NO and 3 for INVALID. The target receives binary `settle(market_id, 1)` or `settle(market_id, 0)`, or a separate `settle_invalid(market_id)`.

## ST-06 Chainlink CRE receiver

The [CRE CLI v1.43.0 testnet mapping](https://github.com/smartcontractkit/cre-cli/blob/v1.43.0/cmd/workflow/simulate/chain/stellar/supported_chains.go) supplies `CC5OVNNU32FQAWHDWIGFUWYRLMPVERESM52S4IYC3MMETI2YDX3N674X`. The [mock forwarder](https://github.com/smartcontractkit/chainlink-stellar/blob/main/contracts/cre/mock_forwarder/src/lib.rs) calls `on_report(sender, metadata, payload)` with its own invoker authorization. The receiver compares the authenticated sender with the immutable forwarder for the pinned trust set. It requires the testnet network ID, `sim_mode=true` and `production=false`. The irreversible `lock_production` refuses an active mock set. Locking after rotation disables even previously pinned mock sets. There is no enabled production L1 transport.

The forwarder strips 45 bytes from the v1 header. The 64 bytes delivered as metadata have these half-open byte ranges.

| Range | Checked against |
| --- | --- |
| 0..32 | Report workflow ID and the live workflow allowlist |
| 32..42 | Ten raw workflow name bytes |
| 42..62 | Twenty raw owner bytes |
| 62..64 | Two report ID bytes |

Governance supplies the last three fields as one 32-byte suffix. Blank owner or name bytes are refused. [Local simulation constants](../../workflows/resolution/metadata.ts) do not identify a registered workflow. See the [workflow rehearsal](../../workflows/resolution/README.md) for trigger validation, simulation signing and the CLI command.

The only accepted payload is at most 8,192 bytes of canonical XDR for this ScVal vector.

```text
(1u32, BytesN<32>(network_id), Address(oracle), Report, Vec<Signature>)
```

`Report` binds the market ID, trust set ID, workflow ID, binary outcome, observation time in seconds, value hash and listing spec hash. The receiver rechecks the pending state, listing, observation bounds, revocations and authorization. Rejecting a report leaves the request pending. A successful transaction on the forwarder alone does not establish receiver acceptance. Check the receiver result and oracle state. The previous two-item payload and direct signed submission are disabled on this revision. Older deployments have a different interface.

The withdrawn price experiment is retained for host-only regression with `--features retired-price-tests`. Its entry points and listing variant are excluded from Wasm builds.

## Signatures

Sign the 32-byte SHA-256 digest of the XDR ScVal tuple below with Ed25519. Encode the payload struct as a ScVal map with symbol keys ordered by field name. The last field of the envelope is a byte string containing the encoded payload.

```text
(Symbol("eros_v1"), Symbol(purpose), BytesN<32>(network_id), Address(oracle), Bytes(XDR(payload)))
```

| Purpose | Payload | Required signers |
| --- | --- | --- |
| `report` | `Report` | Allowlisted simulation signers meeting `report_threshold` |
| `panel` | `PanelResult` | The live runner attestor |
| `reviewed` | `ReviewedProposal` | Live committee members meeting `threshold` |

Read the payload types in [state.rs](src/state.rs). Use the current attempt, rejection mask and early round where applicable. Evidence URI hashes use Keccak-256 over the raw URI bytes. Order signatures by ascending public key. The old `submit_signed_report` entry point remains for SDK encoders and always returns `Unauthorized`.

The independent [Node encoder](tests/vectors/signatures.mjs) uses public test seeds. Verify the checked-in vectors with `node contracts/eros-oracle/tests/vectors/signatures.mjs | cmp - contracts/eros-oracle/tests/vectors/signatures.json`.

## ST-11 Tholos adapter

Use a fresh testnet venue and the locked release build of [Tholos v0.3.0 at 4ec0cdf4](https://github.com/drydocs/tholos/tree/4ec0cdf4fb6c1cd0da15e2a175e346e0b061cdab). The [upstream security policy](https://github.com/drydocs/tholos/blob/4ec0cdf4fb6c1cd0da15e2a175e346e0b061cdab/SECURITY.md) reports no external audit. The adapter requires the exact Wasm SHA-256 `398b2054db393c749a776adb6e82a6d5a4b573eebed187d8eba2493043fcb718`. The shared public Tholos deployment is unused.

1. The venue arbiter registers `add_tholos_route(wasm_hash, liveness_secs, bond, resolvers, stall_secs)` for each distinct duration. The shorthand `add_tholos_window(wasm_hash, liveness_secs, resolvers)` uses the venue minimum and 86,400 seconds. The first bond registered at a duration is its listing term, readable via `bond_terms`. Additional fixed routes at that duration are for direct venue calls only. The sample windows are 60, 90 and 180 seconds. Stale watchdogs select the reviewed window.
2. Each route has its own instance. The parent venue is the admin with no proxy for admin mutations. Tholos uses an inclusive last challenge second, so its window is Eros liveness minus one second. Finalizer reward is fixed at zero. Every path must have a registered window, the same fixed listing minimum and sufficient coverage at the open interest cap. Listing and posting check the venue terms. The trust set and listing must use the oracle's token.
3. The venue retains the seven-decimal testnet USDC SAC and verifies every deposit. Tholos receives restricted six-decimal receipts backed by those deposits. Only a funded Eros call authorizes an exact inbound receipt transfer. This prevents direct upstream assertions and disputes outside Eros. Only the paired Tholos can release receipts. The adapter retires them before paying, burning or holding USDC. This custody choice preserves the Eros burn rule and frozen-recipient recovery.
4. `claim_of(aid)` gives the original bytes. `tholos_case(aid)` gives the upstream address and ID. `tholos_binding(upstream, id)` returns the Eros ID, market, attempt and Keccak claim digest. Both directions commit with the assertion before it can be challenged. A reused ID rolls the call back. A true vote affirms the exact proposed claim, which may itself say NO. A rejected claim returns to the existing review or void rules.
5. Challenge through the venue. A treasury-funded watchdog challenge against a treasury assertion requires the watchdog to authorize both `dispute_via_venue` and the nested Tholos `dispute(watchdog, id)`. The watchdog acts as challenger while the oracle pays the counterbond and receives any proceeds. This preserves the upstream prohibition on self-disputes. Choose independent resolvers. Tholos snapshots the committee at dispute and excludes its parties from voting. The adapter checks the pinned resolver vector and majority. A replacement committee's majority cannot decide an existing route.
6. Anyone may call `finalize_market` or the venue's `try_settle`. A direct upstream finalization still needs this synchronization. The adapter checks the binding, time, parties, verdict, bond and receipt return. A failed or short settlement cannot pay a binary result. A pause, mismatched committee or corrupt upstream state can leave funds in escrow even when the market reaches INVALID. The adapter has no discretionary rescue key.

### Labelled testnet perp rehearsal

Allow at least 86,400 seconds between engine listing and the scheduled close. Leave time for the transaction to land. Register `add_tholos_window(wasm_hash, liveness_secs, resolvers)` at **60 seconds for L1, 90 seconds for automatic L2 and 180 seconds for review, public claims and stale watchdog fallback**. Supply the Eros durations directly. Tholos accepts an odd count of 1 to 21 distinct Stellar addresses in any order. Keep the same ordered vector for all three calls. Three independent resolvers need two matching votes.

The 500,000-lot fixture at 1,112 bps requires a fixed bond of **55,600,000 six-decimal atoms** (55.6 testnet USDC). Set both the venue constructor minimum and the listing minimum to that value when using `add_tholos_window`. The two-USDC minimum fails at this cap. For three concurrent watchdog challenges, fund 166,800,000 Watchdog atoms. Set the per-market funding limit to at least 166,800,000 atoms to allow three treasury-funded attempts. The original assertion and the matching challenge each transfer 556,000,000 seven-decimal SAC units.

The local `dummy_perp_fixed_windows_and_unsorted_resolvers` test checks the horizon boundary, fixed terms, CRE delivery and a two-vote dispute using the optimized perpetual engine. The collateral fixture is a local seven-decimal SAC. The configured Circle testnet USDC address is checked separately by read-only simulation.

### Stalled disputes

The timer starts when the challenge succeeds. At or after that timestamp plus `stall_secs` (1 to 604,800 seconds, 300 in local tests), anyone can trigger a reclaim through `try_settle` or `finalize_market`. Anyone may also authorize and call Tholos `reclaim_stalled_dispute(caller, id)` directly, then synchronize through Eros. Each original depositor receives their own full bond, without a burn or finalizer fee. Anyone can call `retry_refund(aid)` for a blocked transfer. Only still-unpaid sides are retried.

A reclaim has no verdict. The assertion stays disputed and `void_market` applies INVALID at the original deadline. Assertion principal already returned to the oracle is credited to its Assertion ledger at void. Call `close_dispute` after void and `skim` for a treasury counterbond. Principal still missing at void is written off. Late credits follow the existing surplus rule and go to Watchdog via `skim`. An upstream outage or invalid committee can prevent recovery. Continue to maintain and restore TTL for all upstream instances and persistent entries.

### Reproduce the upstream checks

From `stellar/`, the network reads below retrieve public testnet code and the pinned upstream source. All invocations run inside local SDK hosts. No deployment, wallet or live CRE runner is required.

```sh
scripts/build.sh eros-native eros-oracle eros-venue eros-account eros-vault eros-engine
stellar contract fetch --id CC5OVNNU32FQAWHDWIGFUWYRLMPVERESM52S4IYC3MMETI2YDX3N674X --network testnet --out-file target/codex-cre-forwarder.wasm
mkdir -p target/codex-tholos
curl -fsSL https://codeload.github.com/drydocs/tholos/tar.gz/4ec0cdf4fb6c1cd0da15e2a175e346e0b061cdab | tar -xz -C target/codex-tholos --strip-components=1
(cd target/codex-tholos && cargo +1.96.0 build --locked --release -p tholos --target wasm32v1-none)
EROS_TEST_WASM="$PWD/artifacts/wasm" \
CRE_TEST_WASM="$PWD/target/codex-cre-forwarder.wasm" \
THOLOS_TEST_WASM="$PWD/target/codex-tholos/target/wasm32v1-none/release/tholos.wasm" \
cargo test --locked -p eros-oracle -p eros-venue --test cre --test tholos --test venue_journey -- --include-ignored
```

With Bun and the workflow dependencies installed, set `CRE_WORKFLOW_CHECK=1` to compare the Rust forwarder bytes with the workflow encoder. The combined test uses the real native market, a local SAC, a dummy report, synthetic signatures, simulated wallet authorization, downloaded forwarder code and locally compiled Tholos. A second native test times out L1, rejects a late report, verifies a signed synthetic panel result and settles NO after the 90-second window. Separate tests use the small market mock to exercise both committee verdicts, independent deadlines, watchdog funding and frozen recipient recovery.

## Disputes and held funds

`try_settle` returns true only on the call that settles the assertion. Read `status_of` for the verdict and outstanding payout, and `claim_of` for the original bytes matching the claim digest. Only assertions originally opened on the legacy venue accept `arbiter_resolve`. Tholos verdicts come from the upstream contract. The winner receives both bonds less the configured fraction of one bond, rounded down in atoms for the burn.

If payment fails, the venue holds the winner's payout. The original winner authorizes `claim_unpaid`. For an oracle-owned bond call `recover_payout` on the oracle. The treasury credits held principal only when received. A permissionless proposer can collect an underfunded reward later with `claim_owed`.

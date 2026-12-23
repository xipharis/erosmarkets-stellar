# Counterpart contracts (Risk & Clearing, Person B view)

Task B001. Spec v1.1, economic baseline v1.0. This file lists every boundary between the
Risk & Clearing layer and the teams that are not part of it. The B-side proposal freezes at the G0 merge commit.

The rule for every boundary: Risk & Clearing builds the interface and a deterministic mock. It
never builds the counterpart's internals (no CLOB, no AXIS or CRE fetching, no AI panel, committee
or dispute resolution logic). A pass against a mock is reported as `BLOCKED_BY_COUNTERPART` for the live join,
never as a live pass.

## Units at every boundary

| Quantity | Unit | Source |
|---|---|---|
| Order size, position | lots (1 lot = 0.001 claim); orders `u64`, positions `i128`, abs position at most 2^40 | spec §2.1, §7.2 |
| Price | tick `u16` 1..999 = tick/1000 USDC per claim; `pWad = tick * 1e15` | spec §2.1 |
| Cash | Q = one USDC atom × 1e18; external transfers are whole atoms | DEC-01 |
| One lot's YES payoff | exactly 1,000 atoms = `1000*Q` | spec §8.2 |
| Probability, mark, index | `wad` in [0, 1e18]; live risk needs an interior price | spec §2.1 |
| Time | `u64` Unix seconds UTC | spec §2.1 |
| Halt OI | unsigned lots, one-sided, includes the reserve | spec §8.2 |
| Oracle bond exposure | adapter converts `oiHaltLots * 1000` atoms; the engine never computes bonds | spec §8.2 |

## CP-BOOK — order book team

**Risk side (B):** `IBookRiskHooks` (B019) and the book adapter
(B024). Test double `MockBookAdapter` (B020).

Contract: the spec §7.5 hook set, all internal calls in one per-market engine, no external call,
token transfer or callback inside the matching loop:

- `_riskBeginAction() -> RiskSnapshot`
- `_riskTouchAccount(trader, snap)`
- `_riskPrepareTaker(req, snap, mode) -> (TakerPermit, RejectCode)`
- `_riskTryMatchedFill(snap, permit, makerView, proposedLots) -> StepResult`
  (`FILLED`, `PRUNE_MAKER`, `STOP_TAKER`)
- `_riskAdmitRest(...)`, `_riskConvertPermitToRest(...)` -> `(EpochTag, reduceVersion, feeCapQ)`
- `_riskOnUnrest(snap, owner, admittedAt, side, tick, removedLots, releasedFeeCapQ)` (tick is required)
- `_riskCancelAll(trader) -> EpochTag`
- `_riskFinishTaker(snap, permit)`

The book must expose a lossless `OrderView`: owner, slot/generation, side, tick, remaining lots,
expiry ledger, full `u64` market and account epochs, reduce-only version and remaining fee cap.
`maxFills` means maximum examined makers (stale, expired, self and failed makers all count).
Expiry is inclusive: executable while `ledgerSequence <= expiryLedger`; 0 means no expiry.

The book must supply the tick on removal, both epochs, expiry, the reduce-only version
and all three step results. An incompatible field requires a versioned adapter.
Filled lots are released during the fill, so a second unrest would double-release them.
A mock alone leaves the integration `BLOCKED_BY_COUNTERPART`.

## CP-PRICE — price collector team

**Risk side (B):** `IPriceSource`, `PriceIngress` (B016).

Observation envelope: `marketId, sourceId, sequence, observedAt, publishedAt, acceptedAt,
bid/ask depth summaries (lots), impact bid/ask (wad) at depth N, priceWad, source/rules hash,
payload digest`, authenticated by a pinned signer over a domain that includes network ID and engine
address. Rejected: duplicates, backwards sequence or time, future timestamps (tolerance 0 s), wrong
market/source, unauthorized signer. Freshness uses `observedAt`, never `acceptedAt`. B implements
aggregation, TWAPs and guards only.

## CP-ORACLE — resolution oracle team

**Risk side (B):** `IResolutionIngress`, `ResolutionIngress`
(B034), `InvalidPrice` (B035), `SettlementController` (B036).

- Only the pinned `ResolutionOracle` may call `halt()`, `settle(u8 Y)`, `settleInvalid()`.
- `settle(1)` = YES, `settle(0)` = NO; any other Y fails. Oracle `INVALID` and `Voided` both call
  `settleInvalid()`. The engine-local `FinalOutcome {UNSET, NO, YES, INVALID}` is never cast
  from the oracle enum `{NONE, YES, NO, INVALID}`.
- Same outcome again returns `newlyAccepted=false`; a different outcome fails
  `ConflictingFinalOutcome`.
- `materializeScheduledHalt()` is permissionless at/after T.
- `settle*` does constant work: no account loop, no token transfer, no TWAP requirement.
- Halt snapshot reports `oiHaltLots` (includes reserve); bond adapter uses `oiHaltLots * 1000`
  atoms. `Resolution.haltedAt` must copy `economicHaltAt`, not the keeper's late ledger time.
- The oracle never supplies a price. INVALID price comes from `captureInvalidPrice()` over the
  listed `[T-24h, T]` window, or the disclosed 0.5 fallback after `T+1h` for new listings only.

## CP-FACTORY — shared registry/factory

**Risk side (B):** `IMarketConfig` (B019) and an immutable fixture
harness. Immutable: marketId, token, registry, resolution authority, scheduledT, listedAt,
source/rules hashes, INVALID rule (fallback flag, grace, fallback price), template, activation
caps, account bound. Listing gate: `T - listedAt >= 24h` and `T + invalidCaptureGraceSecs <=
listedAt + voidSecs` (voidSecs = 30 days). Mutable calibration is a versioned risk input with a
profile hash; no price or oracle callback can rewrite any immutable field.

## CP-TOKEN — OutcomeVault

**Risk side (B):** `ConversionGate` (B038). Conversion is disabled (DEC-10). It can only ever
activate market-wide, before any cash claim, when every account including the reserve is fully
backed at the halt snapshot. No outcome-token code is written here.

## CP-APP — indexer and frontend

**Risk side (B):** `RiskView` (B032), `frontend/src/lib/risk-sdk` (B038, B042), `frontend/tests/fixtures/app-state-fixtures.json`
(B042). Every value carries units and ledger/config/price/cutoff identity. Unavailable is never 0.
`ORACLE_FINAL_PRICE_PENDING`, `ORACLE_FINAL_PREPARING` and `CLAIMABLE` are distinct. The UI enables
payouts only from `claimsEnabled`.

## Person A (same team, separate lane)

B never writes A files. B consumes A's accounting port, account snapshots and settlement jobs
through the interfaces frozen at G2/G3/G5. Until those exist, B uses provisional stand-ins under
`provisional/` and `contracts/provisional/`, each listed in `docs/merge/B-assumptions.md` with the A
module that replaces it.

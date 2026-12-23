# Risk math units and G0 proposal

Status: A001 implementation; proposed interface `risk-math-g0-draft-1`.
Selected economics: risk specification v1.1, economic baseline v1.0.

## Formula translation

The supplied `full-risk-analysis.pdf`, page 4, identities A1-A6, uses signed
claims `z`, collateral cash `b`, and mark `m`. The selected risk terminology is:

| Analysis notation | Selected representation | Exact conversion |
| --- | --- | --- |
| `z` claims | `positionLots` | `z = positionLots / 1000` |
| `b` collateral units | `cashQ` | `b = cashQ / (10^6 * Q)` |
| `m` mark | `qWad` | `m = qWad / 10^18` |
| `P` execution price | `tick` | `P = tick / 1000` |
| `F` funding per claim | `fundingFQPerLot` | `F = fundingFQPerLot / (1000 * Q)` |
| `Q` in analysis A3 | `oiAllLots` | The PDF's `Q` is OI in claims, **not** the cash scale; multiply by 1000. |
| `T` in analysis A3 | aggregate signed collateral | Not the selected spec's scheduled timestamp `T`. |

The selected risk spec section 2.1 and clearing PDF page 4 fix `Q = 10^18`
subunits per USDC atom. There are `10^6` atoms per USDC.

The dimensionally translated identities are:

```text
fillValueQ = lots * tick * Q
positionValueQ = 1000 * positionLots * priceWad
E0 = cashQ
E1 = cashQ + positionLots * (1000 * Q)
E(priceWad) = cashQ + 1000 * positionLots * priceWad
```

There is no further WAD division. One lot at one tick transfers one atom.
17 lots at tick 613 transfer 10,421 atoms. A 1,000-claim long with cash
`-480,000,000 * Q` has NO equity `-480,000,000 * Q`, YES equity
`520,000,000 * Q`, and mark equity `120,000,000 * Q` at 0.6.
The unit helpers convert values only; paired posting and coverage calculations
belong to A003 onward after G0.

Analysis page 5 A7-A11 distinguishes signed conservation from payable positive
claims. Both endpoint deficits must be covered. Its scalar cash-reserve special
case is not a replacement for the selected reserve account with a signed position.
The selected requirement remains `reserveValueQ[y] >= DbarQ[y] + budgetQ`.

## Bounds and rounding

| Input | Representation and accepted domain |
| --- | --- |
| Position | `i128`, inclusive `[-2^40, 2^40]` lots |
| Cash | `I256`, strict `-2^180 < cashQ < 2^180` |
| Live order quantity | `u64`, nonzero; aggregate orders need wider sums |
| Trading tick | `u16`, 1 through 999 |
| Settlement price | `U256`, 0 through `10^18`, including endpoints |
| Live probability | Strictly inside `(0,10^18)`; calibration can further restrict it |
| Funding index / rate | `I256` Q/lot and Q/lot/second; checked products required later |
| Fees / deficits / budgets | `U256` Q, never atoms |
| Time / epochs / versions | `u64` seconds or counters; checked increment, never wrap |

The Python immutable records validate these boundaries. The specification defines
field widths. Calculation and posting functions must enforce narrower economic bounds. Do not infer validation from a struct declaration.
Default zero account epochs/versions are uninitialized values, not permission to
trade. A funding epoch ID is nonzero. Funding input timestamps must obey
`epochStart <= lastAccruedAt <= effectiveStopAt <= epochEnd`, with a nonempty epoch.

Signed floor and ceiling are mathematical directions for either denominator sign.
For example, `floor(-7/3) = -3` and `ceil(-7/3) = -2`. Zero denominators fail.
Reference integers widen without overflow; production checked/wide division belongs
to A009. Requirements and premium round up in Q; usable assets and payouts round
down. Only funding-rate selection explicitly quantizes toward zero. Transfer both
sides of a paired cash movement by the same exact amount. Atom conversion accepts
nonnegative Q only and retains the fractional remainder in its named ledger.

## Pure inputs and explicit outcomes

`AccountInput`, `OrderInput`, `FundingInput`, and `PayoffInput` have matching
field order in the Python model and specification, using snake_case and camelCase respectively. None
contains storage, token custody, live feed access, or an order-book pointer.

| Boundary | NO | YES | INVALID |
| --- | --- | --- | --- |
| `settle(u8 Y)` | 0 | 1 | Separate entry point; no numeric Y |
| Engine `FinalOutcome` | 1 | 2 | 3 |
| Source `OracleOutcome` | 2 | 1 | 3 |

Never cast enum ordinals across these boundaries. Use explicit mapping functions;
reject unset outcomes and binary Y outside 0/1. An external oracle's `Voided` state
must be routed explicitly by its adapter to INVALID; no unprovided enum ordinal is
invented here. INVALID prices require independently completed capture and remain
in `[0,WAD]`; accepting a typed payoff record is not authorization to settle.

## Book boundary at G0

The book packs a 24-bit slot and an 8-bit generation into the public order ID.
The specification uses wider fields. The adapter must check narrowing conversions
and keep the lot scale explicit. Orders use 64-bit lot quantities and a level total
must fit in 96 bits. A lot at one tick costs one USDC atom. A claim at one tick
costs 0.001 USDC. The pure risk inputs do not define a second order-key format.

## Reproducible checks

Run `bash reference/check.sh` at the repository root and `cargo test --workspace --release`
from `stellar/`. G0 requires A001, A002, B001, B002, the shared interface
and the combined test. Passing one task alone cannot accept G0. Record the toolchain,
source revision, commands, hashes, counts and exit status with the results.
The reference seed is `0x45524f53`. Set `PYTHONHASHSEED=0` for reproducible evidence.

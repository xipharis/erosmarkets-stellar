// The market maker's pricing rules, kept apart from the job so they can be tested without keys or a network.
// Amounts are token units (1,000,000 per claim); perp positions are lots (1,000 per claim). One tick is 0.001.

const UNITS_PER_CLAIM = 1_000_000n, UNITS_PER_LOT = 1000n, OPEN_TICK = 500, CLAIMS_PER_TICK = 5n
/** Leverage makes a perp position cheap to open, so perp trades alone move the price at most 30 ticks (0.03) either way. */
export const PERP_REACH = 30

const clamp = <T extends bigint | number>(x: T, lo: T, hi: T): T => x < lo ? lo : x > hi ? hi : x

/** The maker's one price, from everything it has sold. Each five claims of YES exposure sold (net) move it up a tick,
 * whether they were sold as tokens or as a perp long. A negative position means traders are long against the maker. */
export function fairFrom(yes: bigint, no: bigint, positionLots: bigint): number {
  const reach = BigInt(PERP_REACH) * CLAIMS_PER_TICK * UNITS_PER_CLAIM
  const perp = clamp(-positionLots * UNITS_PER_LOT, -reach, reach)
  return clamp(OPEN_TICK + Number((no - yes + perp) / (CLAIMS_PER_TICK * UNITS_PER_CLAIM)), 50, 950)
}

/** Perp quotes follow the maker's price at once, but stay near the five-minute INDEX, outside whose band no order is taken. */
export const perpMidFrom = (spot: number | undefined, index: number) => spot === undefined ? index : clamp(spot, index - PERP_REACH, index + PERP_REACH)

/** Claims offered at each of the two price levels. A real market needs enough that one ordinary order cannot empty a side,
 * which would leave it without a valid price. */
export const levelClaims = (dummy: boolean) => dummy ? 20n : 100n

/** What to mint and buy so both selling levels and all bids are covered. Claims and USDC are whole numbers. */
export function stockPlan(level: bigint, yes: bigint, no: bigint, usdc: bigint): { mint: bigint; buy: bigint } {
  const levels = 2n, need = level * levels, have = (yes < no ? yes : no) / UNITS_PER_CLAIM
  const mint = have < need ? need - have + 50n : 0n
  // YES bids and NO bids at mirrored prices together cost one USDC per claim, or a little less.
  const cash = usdc / 1_000_000n, want = mint + need + 50n
  return { mint, buy: cash < mint + need ? want - cash + 150n : 0n }
}

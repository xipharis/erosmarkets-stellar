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

/** One price level of the ladder: this many claims, this many ticks from the mid. */
export interface Level { claims: bigint; offset: number }

/** What the maker offers on each side of each token book. Buying YES tokens and selling it NO tokens are the same trade for
 * the maker, and the perp adds 50 claims at 10 ticks, so between two updates a trader can take 2 x (all levels) + 50.
 * That moves the price by a fifth of the claims taken. The second level sits far enough out that buying everything and
 * selling it back at the new price earns nothing. Together the levels span under 50 ticks, so the market keeps a valid
 * price when the first is used up. */
export const ladder = (dummy: boolean): Level[] => dummy
  ? [{ claims: 20n, offset: 10 }, { claims: 20n, offset: 20 }]
  : [{ claims: 25n, offset: 10 }, { claims: 75n, offset: 35 }]
export const ladderClaims = (dummy: boolean) => ladder(dummy).reduce((n, l) => n + l.claims, 0n)

/** A move of more than 100 ticks in five minutes stops new risk until a person lifts it. Our own quotes must not cause that. */
const MOVE_SECS = 330, MOVE_TICKS = 80
export interface Quoted { at: number; mid: number }

/** The next mid: straight to the maker's own price, or as close as the last five minutes of quotes allow. Waiting longer
 * than that would mean selling below its own price. Returns the quotes that still count, with the new one. */
export function nextMid(fair: number, past: Quoted[], at: number): { mid: number; past: Quoted[] } {
  const recent = past.filter((q, i) => at - q.at <= MOVE_SECS || i === past.length - 1), mids = recent.map((q) => q.mid)
  const mid = mids.length ? clamp(fair, Math.max(...mids) - MOVE_TICKS, Math.min(...mids) + MOVE_TICKS) : fair
  return { mid, past: [...recent, { at, mid }] }
}

/** Size of one level. When the mid could not reach the maker's price, the side that would trade at a loss offers only
 * enough to keep the market's price valid. `behind` is the maker's price less the mid, in ticks of this token. */
export const levelSize = (l: Level, buy: boolean, behind: number) => (buy ? behind < 0 : behind > 0) ? 5n : l.claims

/** Perp lots to bid for and offer. INDEX is an average, so after a fast move the perp price lags the maker's own price
 * (`behind`: that price less the perp mid). The side that would then trade at a loss shrinks to one claim: enough for a
 * valid mark, which margin and liquidation need, but not worth trading against. A few ticks are covered by the spread. */
export function perpSizes(full: bigint, behind: number): { bid: bigint; ask: bigint } {
  const thin = full < 1000n ? full : 1000n
  return { bid: behind < -3 ? thin : full, ask: behind > 3 ? thin : full }
}

/** What to mint and buy so every selling level and all bids are covered. `need` is the claims on one side of one book. */
export function stockPlan(need: bigint, yes: bigint, no: bigint, usdc: bigint): { mint: bigint; buy: bigint } {
  const have = (yes < no ? yes : no) / UNITS_PER_CLAIM
  const mint = have < need ? need - have + 50n : 0n
  // YES bids and NO bids at mirrored prices together cost one USDC per claim, or a little less.
  const cash = usdc / 1_000_000n, want = mint + need + 50n
  return { mint, buy: cash < mint + need ? want - cash + 150n : 0n }
}

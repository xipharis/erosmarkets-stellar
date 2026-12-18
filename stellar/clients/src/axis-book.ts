// The INDEX rule `eros-axis-yes-v1`: the price of a market's own YES token on AXIS.
//   1. Take every live order of the YES/collateral pair, counting only what its maker can deliver (AXIS `backed`).
//   2. For each side, take the average price of the best `depthNLots` lots. Bids round down, asks round up.
//   3. INDEX is the midpoint. It is valid only with full depth on both sides, an uncrossed book and a spread
//      within `maxSpreadWad`. An invalid book is still reported, with zero prices, so the vault records a gap.
export const WAD = 10n ** 18n
const UNITS_PER_LOT = 1000n // outcome tokens have 6 decimals; 1 lot = 0.001 claim

/** An order as AXIS stores it: `price` is units bought per unit sold, times 1e18. */
export interface AxisOrder { id: bigint; owner: string; selling: string; buying: string; price: bigint; backed: bigint }
export interface Level { id: bigint; priceWad: bigint; units: bigint }
export interface Book { bids: Level[]; asks: Level[] }
export interface IndexSummary {
  valid: boolean; reason: 'INSUFFICIENT_DEPTH' | 'ENDPOINT_PRICE' | 'CROSSED_BOOK' | 'EXCESSIVE_SPREAD' | null
  priceWad: bigint; bidWad: bigint; askWad: bigint; bidLots: bigint; askLots: bigint
  /** The orders the price rests on. */
  used: bigint[]
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b
// AXIS stores a bid inverted and rounded up, which moves a price by less than 1000 wad units here. Allow for that,
// then round down to nine decimals, so a bid placed at 0.49 reads as exactly 0.49.
const bidWad = (price: bigint, scale: bigint) => (WAD * WAD / (price * scale) + 1000n) / 10n ** 9n * 10n ** 9n
const by = (sign: 1 | -1) => (a: Level, b: Level) => a.priceWad === b.priceWad ? 0 : a.priceWad < b.priceWad ? -sign : sign

/** `scale` is collateral units per 1e-6 dollar (10 for a seven-decimal dollar). */
export function axisBook(orders: readonly AxisOrder[], outcome: string, collateral: string, scale: bigint): Book {
  const book: Book = { bids: [], asks: [] }
  for (const o of orders) {
    if (o.price <= 0n || o.backed <= 0n) continue
    if (o.selling === outcome && o.buying === collateral) book.asks.push({ id: o.id, priceWad: ceilDiv(o.price, scale), units: o.backed })
    else if (o.selling === collateral && o.buying === outcome) book.bids.push({ id: o.id, priceWad: bidWad(o.price, scale), units: o.backed * o.price / WAD })
    else throw new Error('Order of another pair')
  }
  book.bids.sort(by(-1))
  book.asks.sort(by(1))
  return book
}

function walk(side: readonly Level[], units: bigint) {
  let left = units, cost = 0n
  const used: bigint[] = []
  for (const l of side) {
    const take = left < l.units ? left : l.units
    if (take > 0n) used.push(l.id)
    cost += take * l.priceWad
    left -= take
    if (left === 0n) return { cost, used }
  }
  return null
}

export function summarize(book: Book, depthNLots: bigint, maxSpreadWad: bigint): IndexSummary {
  if (depthNLots <= 0n || maxSpreadWad < 0n || maxSpreadWad > WAD) throw new Error('Bad index rule')
  const units = depthNLots * UNITS_PER_LOT
  const lots = (s: readonly Level[]) => s.reduce((n, l) => n + l.units, 0n) / UNITS_PER_LOT
  const b = walk(book.bids, units), a = walk(book.asks, units)
  const bid = b ? b.cost / units : 0n, ask = a ? ceilDiv(a.cost, units) : 0n
  const reason = !b || !a ? 'INSUFFICIENT_DEPTH' : bid === 0n || ask >= WAD ? 'ENDPOINT_PRICE'
    : bid > ask || book.bids[0]!.priceWad > book.asks[0]!.priceWad ? 'CROSSED_BOOK' : ask - bid > maxSpreadWad ? 'EXCESSIVE_SPREAD' : null
  const ok = reason === null
  return { valid: ok, reason, priceWad: ok ? (bid + ask) / 2n : 0n, bidWad: ok ? bid : 0n, askWad: ok ? ask : 0n,
    bidLots: lots(book.bids), askLots: lots(book.asks), used: [...(b?.used ?? []), ...(a?.used ?? [])] }
}

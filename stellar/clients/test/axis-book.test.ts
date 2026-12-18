// Expected values are worked out by hand in the comments, not taken from the code.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { axisBook, summarize, type AxisOrder } from '../src/axis-book.ts'

const YES = 'yes', USD = 'usd', SCALE = 10n, CENT = 10n ** 16n
let n = 0n
// 0.51 dollars per claim = 5.1 dollar units (1e-7) per outcome unit (1e-6).
const ask = (price: bigint, backed: bigint): AxisOrder => ({ id: ++n, owner: 'm', selling: YES, buying: USD, price, backed })
const bid = (price: bigint, backed: bigint): AxisOrder => ({ id: ++n, owner: 'm', selling: USD, buying: YES, price, backed })
const of = (...o: AxisOrder[]) => axisBook(o, YES, USD, SCALE)

test('the two orders placed on AXIS testnet read back as a 0.49 / 0.51 market', () => {
  // Stored by AXIS for a 0.49 bid: 10^18 / 4.9 rounded up = 204081632653061225, holding 4.9 dollars.
  const s = summarize(of(bid(204081632653061225n, 49000000n), ask(5100000000000000000n, 10000000n)), 500n, 5n * CENT)
  assert.deepEqual([s.valid, s.bidWad, s.askWad, s.priceWad], [true, 49n * CENT, 51n * CENT, 50n * CENT])
  assert.deepEqual([s.bidLots, s.askLots], [10000n, 10000n])
})

test('a walk through two levels averages by size and rounds against the reader', () => {
  // 500 lots = 500,000 units. Asks: 300,000 at 0.51 then 200,000 at 0.52 -> 0.514.
  // Bids at 0.40 hold 0.12 dollars = 300,000 units, then 0.38 for the other 200,000 -> 0.392. Mid 0.453, spread 0.122.
  const book = of(ask(5200000000000000000n, 900000n), ask(5100000000000000000n, 300000n), bid(250000000000000000n, 1200000n), bid(263157894736842106n, 3800000n))
  const wide = summarize(book, 500n, 20n * CENT)
  assert.deepEqual([wide.askWad, wide.bidWad, wide.priceWad], [514n * CENT / 10n, 392n * CENT / 10n, 453n * CENT / 10n])
  assert.equal(wide.used.length, 4)
  const tight = summarize(book, 500n, 5n * CENT)
  assert.deepEqual([tight.reason, tight.priceWad, tight.bidWad, tight.askWad], ['EXCESSIVE_SPREAD', 0n, 0n, 0n])
  // A third of a lot-average rounds up for asks: (0.51 + 2 * 0.52) / 3 = 0.516666...7
  const thirds = summarize(of(ask(5100000000000000000n, 1000n), ask(5200000000000000000n, 2000n), bid(200000000000000000n, 5000000n)), 3n, 10n * CENT)
  assert.equal(thirds.askWad, 516666666666666667n)
})

test('unbacked, thin, one-sided and crossed books never produce a price', () => {
  const good = [bid(204081632653061225n, 49000000n), ask(5100000000000000000n, 10000000n)]
  assert.equal(summarize(of(good[0]!), 500n, CENT).reason, 'INSUFFICIENT_DEPTH')
  assert.equal(summarize(of(good[0]!, { ...good[1]!, backed: 499999n }), 500n, 5n * CENT).reason, 'INSUFFICIENT_DEPTH')
  assert.equal(summarize(of(good[0]!, { ...good[1]!, backed: 0n }), 500n, 5n * CENT).askLots, 0n)
  assert.equal(summarize(of(...good, bid(192307692307692308n, 52000000n)), 500n, 5n * CENT).reason, 'CROSSED_BOOK')
  assert.throws(() => of({ ...good[0]!, buying: 'other' }), /another pair/)
})

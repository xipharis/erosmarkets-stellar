// Expected prices are worked out by hand: one tick (0.001) for every five claims, starting at 0.500.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fairFrom, levelClaims, perpMidFrom, stockPlan } from '../ops/quote-rules.ts'
const units = (claims: number) => BigInt(claims) * 1_000_000n, lots = (claims: number) => BigInt(claims) * 1000n

test('selling YES tokens raises the price, selling NO lowers it', () => {
  assert.equal(fairFrom(units(50), units(50), 0n), 500)
  assert.equal(fairFrom(units(70), units(150), 0n), 516) // 80 YES sold
  assert.equal(fairFrom(units(150), units(70), 0n), 484)
  assert.equal(fairFrom(units(50), units(54), 0n), 500) // under five claims: no move
})

test('perp trades move the same price', () => {
  assert.equal(fairFrom(units(50), units(50), -lots(10)), 502) // a trader is long 10
  assert.equal(fairFrom(units(50), units(50), lots(50)), 490) // traders are short 50
  assert.equal(fairFrom(units(70), units(150), -lots(10)), 518) // 80 tokens and 10 claims of perp
  assert.equal(fairFrom(units(60), units(50), -lots(10)), 500) // bought back as tokens: flat again
})

test('perp trades alone reach 30 ticks and the price stays inside 50 to 950', () => {
  assert.equal(fairFrom(0n, 0n, -lots(150)), 530)
  assert.equal(fairFrom(0n, 0n, -lots(100_000)), 530)
  assert.equal(fairFrom(0n, 0n, lots(100_000)), 470)
  assert.equal(fairFrom(0n, units(100_000), 0n), 950)
  assert.equal(fairFrom(units(100_000), 0n, 0n), 50)
})

test('perp quotes follow the maker but stay near INDEX', () => {
  assert.equal(perpMidFrom(undefined, 505), 505)
  assert.equal(perpMidFrom(518, 505), 518)
  assert.equal(perpMidFrom(560, 505), 535)
  assert.equal(perpMidFrom(400, 505), 475)
})

test('the maker mints and buys enough for two levels a side', () => {
  assert.deepEqual([levelClaims(true), levelClaims(false)], [20n, 100n])
  assert.deepEqual(stockPlan(100n, units(200), units(250), units(200)), { mint: 0n, buy: 0n })
  // 70 of 200 held: mint 130 + 50. Needs 180 + 200 = 380 USDC and has 338, so buy up to 430 and 150 spare.
  assert.deepEqual(stockPlan(100n, units(70), units(150), units(338)), { mint: 180n, buy: 242n })
  assert.deepEqual(stockPlan(20n, units(40), units(50), units(39)), { mint: 0n, buy: 201n })
})

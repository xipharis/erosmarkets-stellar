// Expected prices are worked out by hand: one tick (0.001) for every five claims, starting at 0.500.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fairFrom, ladder, ladderClaims, levelSize, nextMid, perpMidFrom, perpSizes, stockPlan } from '../ops/quote-rules.ts'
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

test('the maker mints and buys enough for its whole ladder', () => {
  assert.deepEqual([ladderClaims(true), ladderClaims(false)], [40n, 100n])
  assert.deepEqual(stockPlan(200n, units(200), units(250), units(200)), { mint: 0n, buy: 0n })
  // 70 of 200 held: mint 130 + 50. Needs 180 + 200 = 380 USDC and has 338, so buy up to 430 and 150 spare.
  assert.deepEqual(stockPlan(200n, units(70), units(150), units(338)), { mint: 180n, buy: 242n })
  assert.deepEqual(stockPlan(40n, units(40), units(50), units(39)), { mint: 0n, buy: 201n })
})

test('the mid goes straight to the maker price, at most 80 ticks from any quote of the last five minutes', () => {
  const at = (t: number, mid: number) => ({ at: t, mid })
  assert.equal(nextMid(516, [at(0, 500)], 60).mid, 516)
  assert.equal(nextMid(700, [at(0, 500)], 60).mid, 580)
  assert.equal(nextMid(700, [at(0, 500), at(60, 580)], 120).mid, 580) // 500 is still within five minutes
  assert.equal(nextMid(700, [at(0, 500), at(60, 580)], 331).mid, 660) // only 580 counts now
  assert.equal(nextMid(300, [at(0, 500), at(60, 540)], 120).mid, 460)
  assert.equal(nextMid(505, [at(0, 500)], 9000).mid, 505) // the last quote counts however old
  assert.equal(nextMid(510, [], 0).mid, 510)
})

test('when the mid is held back, only the losing side shrinks', () => {
  const l = { claims: 75n, offset: 35 }
  assert.deepEqual([levelSize(l, false, 40), levelSize(l, true, 40)], [5n, 75n])
  assert.deepEqual([levelSize(l, false, -40), levelSize(l, true, -40)], [75n, 5n])
  assert.deepEqual([levelSize(l, false, 0), levelSize(l, true, 0)], [75n, 75n])
})

test('the market keeps a valid price when the first level is bought out', () => {
  // The listing accepts a best bid and ask at most 50 ticks apart.
  for (const dummy of [true, false]) assert.ok(ladder(dummy)[0]!.offset + ladder(dummy)[1]!.offset < 50)
})

test('the lagging side of the perp shrinks to one claim', () => {
  assert.deepEqual(perpSizes(50_000n, 0), { bid: 50_000n, ask: 50_000n })
  assert.deepEqual(perpSizes(50_000n, 3), { bid: 50_000n, ask: 50_000n })
  assert.deepEqual(perpSizes(50_000n, 4), { bid: 50_000n, ask: 1000n })
  assert.deepEqual(perpSizes(50_000n, -4), { bid: 1000n, ask: 50_000n })
})

type Step = [tokens: number, perp: number]
/** A trader against the whole maker, one update a minute. Claims, positive to buy; money is in ticks times claims. Tokens
 * come from the YES and NO books together, best price first. The maker's margin holds about 130 claims of perp. INDEX is
 * the average of the last five mids. After the plan the trader sells everything back. Returns the profit in USDC. */
function roundTrip(dummy: boolean, plan: Step[], back: number) {
  let tokens = 0, perp = 0, cash = 0, now = 0, mid = 500, fair = 500, perpMid = 500, past = [{ at: 0, mid }]
  const mids = [500, 500, 500, 500, 500]
  const act = ([want, wantPerp]: Step) => {
    const side = Math.sign(want), z = perpSizes(50_000n, fair - perpMid)
    let left = Math.abs(want)
    for (const l of ladder(dummy)) {
      const n = Math.min(left, 2 * Number(levelSize(l, side < 0, fair - mid)))
      left -= n
      tokens += side * n
      cash -= side * n * (mid + side * l.offset)
    }
    const n = Math.max(-Number(z.bid) / 1000, -130 - perp, Math.min(wantPerp, Number(z.ask) / 1000, 130 - perp))
    perp += n
    cash -= n * (perpMid + Math.sign(n) * 10)
    now += 60
    fair = fairFrom(0n, units(1) * BigInt(tokens), BigInt(-perp) * 1000n)
    ;({ mid, past } = nextMid(fair, past, now))
    mids.push(mid)
    perpMid = perpMidFrom(mid, Math.round(mids.slice(-5).reduce((a, b) => a + b) / 5))
  }
  plan.forEach(act)
  for (let i = 0; tokens || perp; i++) {
    if (i > 400) throw new Error('never flat')
    act([-Math.sign(tokens) * Math.min(Math.abs(tokens), back), -perp])
  }
  return cash / 1000
}

test('buying from the maker and selling back never pays', () => {
  const wait = (n: number): Step[] => Array(n).fill([0, 0])
  // One tick of rounding can be worth a cent or two, less than it costs to try.
  const check = (dummy: boolean, plan: Step[], back: number) => {
    const profit = roundTrip(dummy, plan, back)
    assert.ok(profit <= 0.02, `${dummy ? 'dummy' : 'real'} ${JSON.stringify(plan)}, back by ${back}: earned ${profit} USDC`)
  }
  for (const dummy of [true, false]) for (const back of [10, 50, 100, 200]) for (const sign of [1, -1]) {
    for (const perp of [0, 25, 50]) for (const n of [0, 10, 50, 100, 150, 200]) for (const rounds of [1, 2, 3, 5]) for (const pause of [0, 1, 6]) {
      check(dummy, [...Array<Step>(rounds).fill([sign * n, sign * perp]), ...wait(pause)], back)
      // Cheap leverage first, then tokens to push the price.
      check(dummy, [...Array<Step>(3).fill([0, sign * perp]), ...Array<Step>(rounds).fill([sign * n, 0]), ...wait(pause)], back)
    }
  }
  // Plans a random search found against earlier versions of these rules, worth 19 and 3 USDC.
  check(false, [[0, 0], [-25, -50], [0, 0], [0, -25], [200, 50], [150, 0], [200, 50], [25, 50], [0, 50], [25, 50], ...wait(3), [-200, -50], [-150, 0], [-200, -50], [-25, -50], [-25, -50], [-150, -50], [-150, -50], [0, -25], ...wait(4)], 100)
  check(true, [[-150, -50], [0, 0], [0, -25], ...wait(5), [-150, -50], [0, -25], [0, -50], [150, 50], [100, 50], [200, 50], [100, 50], [50, 25], [25, 50], ...wait(4)], 100)
})

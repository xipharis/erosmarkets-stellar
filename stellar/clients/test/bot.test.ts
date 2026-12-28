// Expected values: the normal distribution from printed tables, everything else worked out by hand in the comments.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Keypair } from '@stellar/stellar-sdk'
import { fromKraken, fromNowcast } from '../ops/bot-anchors.ts'
import { botWallet } from '../ops/bot-wallet.ts'
import { calm, chanceAbove, checkSettings, dailyVol, decide, filledClaims, glide, limitTick, nextWait, normal, targetTick, toTick, type Books, type Leg, type Settings, zigzag } from '../ops/bot-rules.ts'

const S: Settings = { maxClaims: 500, wander: 25, swing: [6, 16], glidePerHour: 8, minGap: 14, tradeClaims: [8, 25], waitSecs: [120, 600], dailyUsdc: 1000 }
const near = (a: number, b: number, by = 5e-4) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)
// The maker's books around a YES mid of 0.500.
const books: Books = { yes: { bid: { tick: 490, claims: 25 }, ask: { tick: 510, claims: 25 } }, no: { bid: { tick: 490, claims: 25 }, ask: { tick: 510, claims: 25 } } }
const view = { target: 540, mid: 500, held: { yes: 0, no: 0 }, usdc: 1000, spentToday: 0, books }

test('the normal distribution matches the table', () => {
  near(normal(0), 0.5); near(normal(1), 0.8413); near(normal(-1), 0.1587); near(normal(1.96), 0.975); near(normal(-1.64), 0.0505)
})

test('the chance of ending above the strike', () => {
  near(chanceAbove(50_000, 50_000, 0.02, 25), 0.4801) // spread 0.1, so z = -0.05
  near(chanceAbove(50_000 * Math.exp(0.1), 50_000, 0.02, 25), 0.8289) // z = 1 - 0.05
  assert.ok(chanceAbove(51_000, 50_000, 0.02, 1) > chanceAbove(51_000, 50_000, 0.02, 25)) // a lead counts more near the end
  assert.throws(() => chanceAbove(NaN, 50_000, 0.02, 1))
  assert.throws(() => chanceAbove(50_000, 50_000, 0.02, 0))
})

test('daily volatility comes from the closes', () => {
  near(dailyVol(Array.from({ length: 11 }, (_, i) => i % 2 ? Math.exp(0.03) : 1)), 0.03, 1e-9)
  assert.throws(() => dailyVol([1, 2]))
})

test('Kraken: the open candle is the price, and only finished days give the volatility', () => {
  const now = 1_798_370_000, day = 86_400, open = 1_798_329_600
  const rows = Array.from({ length: 40 }, (_, i) => [open - (39 - i) * day, '0', '0', '0', i === 39 ? '50000' : i % 2 ? String(100 * Math.exp(0.02)) : '100'])
  const body = { error: [], result: { XXBTZUSD: rows } }, r = fromKraken(body, 'XXBTZUSD', 50_000, now, now + 25 * day)
  assert.deepEqual(r, { tick: 480, why: { price: 50_000, dailyVol: 0.02 } }) // 0.4801 as above
  assert.throws(() => fromKraken(body, 'XXBTZUSD', 50_000, now + 2 * day, now + 25 * day), /old/)
  assert.throws(() => fromKraken({ error: ['EGeneral:Too many requests'] }, 'XXBTZUSD', 50_000, now, now + day), /unexpected/)
})

test('Cleveland Fed: the latest forecast of the right month', () => {
  const chart = (subcaption: string, values: string[]) => ({ chart: { subcaption }, dataset: [{ seriesname: 'Core CPI Inflation', data: [{ value: '9' }] }, { seriesname: 'CPI Inflation', data: values.map((value) => ({ value })) }] })
  const a = { month: '2026-12', threshold: 3.65, error: 0.15 }
  assert.deepEqual(fromNowcast([chart('2026-11', ['5']), chart('2026-12', ['3.2', '3.5', ''])], a), { tick: 159, why: { forecast: 3.5 } }) // z = -1
  assert.throws(() => fromNowcast([chart('2026-11', ['5'])], a), /no forecast/)
  assert.throws(() => fromNowcast({}, a), /no forecast/)
})

test('a leg runs until the price passes its turn, then the direction changes', () => {
  const up = zigzag(undefined, 500, 500, [6, 16], 0.5)
  assert.deepEqual(up, { up: true, turn: 511 }) // 6 + half of 10
  assert.equal(zigzag(up, 510, 500, [6, 16], 0), up)
  const down = zigzag(up, 511, 500, [6, 16], 0)
  assert.deepEqual(down, { up: false, turn: 494 })
  assert.equal(zigzag(down, 495, 500, [6, 16], 1), down)
  assert.deepEqual(zigzag(down, 494, 500, [6, 16], 1), { up: true, turn: 516 })
  assert.equal(zigzag(undefined, 520, 500, [6, 16], 0).up, false)
})

test('the centre moves towards the goal at a limited speed and does not pass it', () => {
  assert.equal(glide(500, 450, 1800, 8), 496)
  assert.equal(glide(500, 450, 36_000 * 9, 8), 450)
  assert.equal(glide(440, 450, 0, 8), 440)
})

test('an anchor within the position limit is used as it is', () => {
  assert.deepEqual(targetTick(480, 10, 500, 0, S), { target: 490, reached: true })
})

test('an anchor out of reach gives a target that still leaves room to trade both ways', () => {
  // 500 claims move the price 100 ticks. 25 are kept for drift, so the centre is at most 75 from the price without the bot.
  assert.deepEqual(targetTick(60, 0, 540, 0, S), { target: 465, reached: false })
  // Later the bot holds 375 NO and has moved the price to 465: the same target, not one that runs away with it.
  assert.deepEqual(targetTick(60, 0, 465, -375, S), { target: 465, reached: false })
  assert.equal(targetTick(60, -25, 465, -375, S).target, 440) // needs 500 NO: exactly the limit
})

test('the bot buys the side that is too cheap', () => {
  assert.deepEqual(decide(view, S, 1), { token: 'yes', buy: true, tick: 510, claims: 25 })
  assert.deepEqual(decide({ ...view, target: 460 }, S, 1), { token: 'no', buy: true, tick: 510, claims: 25 })
  assert.equal(decide(view, S, 0) instanceof Object && (decide(view, S, 0) as { claims: number }).claims, 8)
})

test('it sells what it holds before buying the other token', () => {
  assert.deepEqual(decide({ ...view, held: { yes: 0, no: 12.5 } }, S, 1), { token: 'no', buy: false, tick: 490, claims: 12 })
  assert.deepEqual(decide({ ...view, target: 460, held: { yes: 40, no: 0 } }, S, 1), { token: 'yes', buy: false, tick: 490, claims: 25 })
})

test('it does nothing without a good reason', () => {
  assert.match(decide({ ...view, target: 513 }, S, 1) as string, /close/)
  assert.match(decide({ ...view, books: { ...books, yes: { ...books.yes, ask: { tick: 541, claims: 25 } } } }, S, 1) as string, /spread/)
  assert.match(decide({ ...view, books: { yes: {}, no: {} } }, S, 1) as string, /no order/)
})

test('every limit holds', () => {
  const claims = (v: object, r = 1) => { const t = decide({ ...view, ...v }, S, r); return typeof t === 'string' ? t : t.claims }
  assert.equal(claims({ held: { yes: 490, no: 0 } }), 10) // 500 at most
  assert.match(claims({ held: { yes: 500, no: 0 } }) as string, /limit/)
  assert.equal(claims({ usdc: 5.2 }), 10) // 10.19 claims at 0.51
  assert.equal(claims({ spentToday: 994.9 }), 10) // 5.1 USDC left
  assert.match(claims({ spentToday: 1000 }) as string, /limit/)
  assert.equal(claims({ books: { ...books, yes: { ...books.yes, ask: { tick: 510, claims: 6 } } } }), 6)
})

test('a sale leaves room for how AXIS rounds a bid', () => {
  // Seen live on 27 December 2026: a bid of 0.530 is stored as 0.188679245283018868 NO per tenth of a USDC, just over 1/5.3.
  const stored = 188679245283018868n, worth = (tick: bigint) => tick * 10n * stored // 10^21 is exactly the bid's price
  const sale = { token: 'no', buy: false, tick: 530, claims: 15 } as const
  assert.ok(worth(530n) > 10n ** 21n) // asking 0.530 is too much
  assert.ok(worth(BigInt(limitTick(sale))) <= 10n ** 21n)
  assert.equal(limitTick({ ...sale, buy: true }), 530)
})

test('an empty fill is seen as one', () => {
  assert.equal(filledClaims(false, [15_000_000n, 79_499_999n, null]), 15) // from the simulated sale at 0.529
  assert.equal(filledClaims(false, [0n, 0n, null]), 0)
  assert.throws(() => filledClaims(false, null))
})

test('it trades only after watching a calm market', () => {
  const seen = (...x: [number, number][]) => x.map(([at, tick]) => ({ at, tick }))
  assert.equal(calm([], 1000), false)
  assert.equal(calm(seen([0, 500], [150, 500]), 164), false) // watched for less than 165 seconds
  assert.equal(calm(seen([0, 500], [150, 500]), 165), true)
  assert.equal(calm(seen([0, 500], [150, 561]), 165), false)
  assert.equal(calm(seen([0, 500], [300, 561]), 329), false) // still judged over the whole 330 seconds
  assert.equal(calm(seen([0, 500], [300, 560]), 330), true)
  assert.equal(calm(seen([0, 500], [300, 561]), 330), false)
  assert.equal(calm(seen([0, 500], [100, 561], [200, 500]), 330), false) // up and back is still a move
  assert.equal(calm(seen([0, 600], [300, 500], [630, 500]), 630), true) // an old move no longer counts
})

test('waits and settings stay in range', () => {
  assert.deepEqual([nextWait(S, 0), nextWait(S, 1)], [120, 600])
  assert.deepEqual([toTick(0), toTick(1)], [60, 940])
  assert.throws(() => checkSettings({ ...S, maxClaims: 125 }), /too small/)
  assert.throws(() => checkSettings({ ...S, minGap: 10 }), /range/)
  assert.throws(() => checkSettings({ ...S, swing: [6, 25] }), /range/)
  assert.throws(() => checkSettings({ ...S, waitSecs: [600, 120] }), /range/)
  for (const s of Object.values(JSON.parse(readFileSync(join(import.meta.dirname, '../ops/bots.json'), 'utf8')))) checkSettings(s as Settings)
})

test('a run of two days: it keeps turning, reaches the goal, and passes no limit', () => {
  // The market maker's rule: one tick for every five claims it sells, quotes 10 ticks either side, 25 claims each.
  let seed = 7, yes = 0, no = 0, usdc = 1000, centre = 540, most = 0, turns = 0, leg: Leg | undefined
  const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647, path: number[] = []
  for (let i = 0; i < 1500; i++) {
    const mid = 540 + Math.trunc((yes - no) / 5), bid = mid - 10, ask = mid + 10, level = (tick: number) => ({ tick, claims: 25 })
    centre = glide(centre, targetTick(60, 0, mid, yes - no, S).target, 115, S.glidePerHour)
    const next = zigzag(leg, mid, centre, S.swing, random())
    if (leg && next.up !== leg.up) turns++
    leg = next
    const t = decide({ target: leg.up ? Math.max(leg.turn, mid + S.minGap) : Math.min(leg.turn, mid - S.minGap), mid, held: { yes, no }, usdc, spentToday: 0,
      books: { yes: { bid: level(bid), ask: level(ask) }, no: { bid: level(1000 - ask), ask: level(1000 - bid) } } }, S, random())
    path.push(mid)
    assert.ok(typeof t !== 'string', `stopped at ${i}: ${t}`)
    const n = t.buy ? t.claims : -t.claims
    if (t.token === 'yes') yes += n; else no += n
    usdc -= n * t.tick / 1000
    most = Math.max(most, Math.abs(yes - no))
    assert.ok(yes >= 0 && no >= 0 && usdc >= 0)
    const window = path.slice(-6) // five and a half minutes at the shortest wait, about one pass a minute
    assert.ok(Math.max(...window) - Math.min(...window) <= 60)
  }
  assert.ok(most <= 500, `held ${most}`)
  assert.ok(turns > 150, `${turns} turns`)
  const late = path.slice(-300)
  // Around 465, at most 16 ticks to a turn and 5 past it.
  assert.ok(Math.min(...late) >= 443 && Math.max(...late) <= 487, `${Math.min(...late)} to ${Math.max(...late)}`)
  console.log(`# turns ${turns}, late range ${Math.min(...late)}-${Math.max(...late)}, value lost ${(1000 - usdc - yes * late.at(-1)! / 1000 - no * (1000 - late.at(-1)!) / 1000).toFixed(0)} USDC in 1500 trades`)
})

test('the bot refuses a key that has a role in the deployment', () => {
  const k = Keypair.random()
  assert.equal(botWallet(k.secret(), { keeper: Keypair.random().publicKey() }).publicKey(), k.publicKey())
  assert.throws(() => botWallet(k.secret(), { keeper: 'G', maker: k.publicKey() }), /This is the maker key/)
})

test('the bot stops without a usable key, and never prints one', () => {
  const home = mkdtempSync(join(tmpdir(), 'eros-bot-'))
  const bot = (secret: string) => spawnSync(process.execPath, ['--import', 'tsx', 'ops/bot.ts', 'check'], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, HOME: home, EROS_BOT_SECRET: secret } })
  try {
    const none = bot(''), bad = bot(Keypair.random().secret().slice(0, -1) + '!')
    assert.match(none.stderr, /No bot wallet/)
    assert.match(bad.stderr, /not a Stellar secret key/)
    assert.doesNotMatch(bad.stderr + bad.stdout, /S[A-Z2-7]{40,}/)
  } finally { rmSync(home, { recursive: true }) }
})

// The limits are the testnet oracle's own (ops/deploy.ts). Thresholds and times are worked out by hand from the sources.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { evaluateResponse, hostOf, validateSpec } from '../../../oracle/src/feedspec/index.ts'
import { mayAsk } from '../ops/feed.ts'
import { endOf, feedOf, type MarketFile } from '../ops/market-file.ts'

const DIR = join(import.meta.dirname, '../ops/markets')
const load = (slug: string) => JSON.parse(readFileSync(join(DIR, `${slug}.json`), 'utf8')) as MarketFile
const files = readdirSync(DIR).map((f) => load(f.replace(/\.json$/, '')))
const BOUNDS = { bufferMinSecs: 60, bufferMaxSecs: 900, l1TimeoutMinSecs: 120, l1TimeoutMaxSecs: 21_600 }
const ask = (m: MarketFile, body: unknown) => { const text = JSON.stringify(body); return evaluateResponse(feedOf(m)!, 200, text, text.length).status }

test('every market file has a feed the oracle accepts', () => {
  for (const m of files.filter((x) => x.feed)) assert.equal(validateSpec(feedOf(m, 6_434_743)!, m.evidenceHosts[0]!, true, BOUNDS), 0, m.slug)
})

test('a dummy asks about the ledger chosen at listing', () => {
  const f = feedOf(load('dummy-yes'), 123)!
  assert.deepEqual([f.urlParam, f.finalValue, f.valueType, f.decimals], ['123', '123', 1, 0])
  assert.equal(endOf(load('dummy-yes'), 1000), 1000 + 88_200)
  assert.equal(endOf(load('dummy-yes'), 1000, '2'), 8200)
})

test('a real market keeps its own end', () => {
  const btc = load('btc-50k-jan22')
  assert.equal(endOf(btc, 0), 1_800_662_400) // 23 January 2027, 00:00 UTC
  assert.equal(endOf(load('us-cpi-dec-2026'), 0), 1_799_847_000) // 13 January 2027, 13:30 UTC
  assert.throws(() => endOf(btc, 0, '24'), /do not pass hours/)
  assert.throws(() => endOf(btc, 1_800_662_400), /already ended/)
  assert.throws(() => endOf({ ...btc, endsAt: undefined }, 0), /needs endsAt/)
  assert.throws(() => feedOf({ ...btc, feed: { ...btc.feed!, urlParam: undefined } }, 5), /needs urlParam/)
})

test('Bitcoin: only a close above 50,000 in the named candle is YES', () => {
  const m = load('btc-50k-jan22'), candle = (open: number, close: string) => ({ error: [], result: { XXBTZUSD: [[open, '1', '99999', '1', close, '1', '1', 1]], last: open } })
  assert.equal(ask(m, candle(1_800_576_000, '50000.1')), 'YES')
  assert.equal(ask(m, candle(1_800_576_000, '50000.0')), 'NO')
  assert.equal(ask(m, candle(1_800_576_000, '49999.9')), 'NO')
  assert.equal(ask(m, candle(1_800_489_600, '60000.0')), 'NOT_READY') // the day before
})

test('inflation: 335.882 is the first index that rounds to 3.7%', () => {
  const m = load('us-cpi-dec-2026'), body = (period: string, value: string) => ({ status: 'REQUEST_SUCCEEDED', Results: { series: [{ seriesID: 'CUUR0000SA0', data: [{ year: '2026', period, value }] }] } })
  // 324.054 x 1.0365 = 335.881971, in millionths to stay exact.
  assert.ok(335_882n * 10_000n >= 324_054n * 10_365n && 335_881n * 10_000n < 324_054n * 10_365n)
  assert.equal(ask(m, body('M12', '335.882')), 'YES')
  assert.equal(ask(m, body('M12', '335.881')), 'NO')
  assert.equal(ask(m, body('M11', '336.040')), 'NOT_READY') // November is still the latest
  assert.equal(ask(m, { status: 'REQUEST_NOT_PROCESSED', Results: {} }), 'NOT_READY') // daily allowance used up
})

test('a feed with a daily allowance is asked every 20 minutes, others every time', () => {
  const bls = load('us-cpi-dec-2026').feed!.urlTemplate, kraken = load('btc-50k-jan22').feed!.urlTemplate
  assert.equal(hostOf(bls), 'api.bls.gov')
  assert.deepEqual([0n, 1199n, 1200n, 2399n, 2400n].map((t) => mayAsk('cpi', bls, t)), [true, false, true, false, true])
  assert.deepEqual([0n, 15n].map((t) => mayAsk('btc', kraken, t)), [true, true])
})

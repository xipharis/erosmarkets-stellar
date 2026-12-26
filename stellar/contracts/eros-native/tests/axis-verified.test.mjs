// Scripted transport only. The WASM suite separately runs actual AXIS fills.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import {
  AXIS_TESTNET,
  axisPair,
  axisListings,
  axisVerifiedBook,
  axisVerifiedQuote,
  axisIndex,
  axisTrade,
  axisQuote,
  AXIS_TESTNET_API,
} from '../../../clients/src/axis.ts'
import { USDC_CONTRACT as usd } from '../../../clients/src/network.ts'

const { StrKey, scValToNative } = createRequire(new URL('../../../clients/package.json', import.meta.url))(
  '@stellar/stellar-sdk',
)
const id = (n) => StrKey.encodeContract(Buffer.alloc(32, n))
const maker = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 7))
const vault = { yes: id(1), no: id(2), target: id(3), scheduled_t: 2_000_000n, resolved: false }
const pairs = ['yes', 'no'].map((side) => axisPair(AXIS_TESTNET, { token: usd, scale: 10n }, vault, side))
const [yes, no] = pairs
const t = 1_000_000n
const args = (call) =>
  call.operation.body.invokeHostFunctionOp.hostFunction.invokeContract.args.map((x) => scValToNative(x))
const CENT = 10n ** 16n
const ask = {
  id: 1n,
  owner: maker,
  selling: vault.yes,
  buying: usd,
  amount: 500_000n,
  price: 510n * CENT,
  expires: t + 1n,
}
const bid = {
  id: 2n,
  owner: maker,
  selling: usd,
  buying: vault.yes,
  amount: 2_450_000n,
  price: 204081632653061225n,
  expires: 0n,
}
function fixture() {
  const orders = new Map([
    [1n, ask],
    [2n, bid],
  ])
  const seen = []
  const options = {
    clock: () => t,
    get: async () =>
      Response.json([
        { id: '1', price: '12', backed: '0', status: 'EXPIRED' },
        { id: '2', owner: 'fake' },
        { id: '2' },
        { id: '3' },
      ]),
    source: {
      latest: async () => ({ sequence: 123, time: t }),
      read: async (contract, method, ...params) => {
        if (method === 'order') seen.push(params[0])
        const value = {
          frozen: false,
          config: { oracle: id(4), market_listing_fee: 9000n, min_trade_size: 10000n },
          market: {
            base: { asset: usd, decimals: 7, listed: true },
            quote: { asset: params[0], decimals: 0, listed: false },
          },
          order: orders.get(params[0]) ?? null,
          decimals: contract === id(4) ? 14 : contract === usd ? 7 : 6,
          balance: 100_000_000n,
          allowance: 100_000_000n,
          authorized: true,
        }[method]
        assert.notEqual(value, undefined, method)
        return { ledger: 123, value }
      },
      cache: async () => ({ ledger: 123, value: { price: 10n ** 14n, decimals: 14, timestamp: t - 1n } }),
      storage: async () => ({
        ledger: 123,
        value: {
          until: new Map([...orders.keys()].map((key) => [key, 123])),
          lines: new Map([[maker, { available: 10_000_000n, room: 10_000_000n }]]),
        },
      }),
    },
  }
  const intercept = (fn) => {
    const orig = options.source.read
    options.source.read = async (c, m, ...a) => fn(c, m, a, await orig(c, m, ...a))
  }
  return { options, orders, seen, intercept }
}
const index = (options) => axisIndex(yes, 500n, 5n * CENT, options)

test('a direct take verifies each quote ID, drops foreign, own and off-limit orders, then walks best first', async () => {
  const { options, orders, seen } = fixture()
  const trade = { trader: id(8), buy: true, kind: 'ioc', tick: 520, lots: 500n, now: t }
  orders.set(3n, { ...ask, id: 3n, price: 500n * CENT, amount: 100_000n })
  orders.set(4n, { ...ask, id: 4n, price: 530n * CENT })
  orders.set(5n, { ...ask, id: 5n, selling: vault.no })
  orders.set(6n, { ...ask, id: 6n, owner: trade.trader, price: 490n * CENT })
  options.get = async () =>
    Response.json({
      status: 'success',
      direction: 'strict_receive',
      sellingAsset: usd,
      buyingAsset: vault.yes,
      paths: [
        {
          path: [
            { selling: usd, buying: vault.yes, worstPrice: '1', orders: ['1', '7', '6', '5', '4', '2', '3'] },
          ],
        },
      ],
    })
  const q = await axisVerifiedQuote(yes, trade, options)
  assert.deepEqual(seen.sort(), [1n, 2n, 3n, 4n, 5n, 6n, 7n])
  assert.deepEqual(q, {
    now: { sequence: 123, time: t },
    orders: [3n, 1n],
    sold: 2_540_000n,
    bought: 500_000n,
    complete: true,
  })
  assert.deepEqual(args(axisTrade(yes, { ...trade, now: q.now.time, orders: q.orders }))[7], q.orders)
  orders.delete(1n)
  const partial = await axisVerifiedQuote(yes, trade, options)
  assert.deepEqual([partial.orders, partial.bought, partial.complete], [[3n], 100_000n, false])
})

test('verified sell quotes respect AXIS inverse-price rounding, expiry, liquidity and the API outage fallback', async () => {
  const { options, intercept } = fixture()
  const trade = { trader: id(8), buy: false, kind: 'fok', tick: 480, lots: 500n, now: t }
  options.get = async () => {
    throw Error('offline')
  }
  await assert.rejects(axisVerifiedQuote(yes, trade, options), /offline/)
  const supplied = await axisVerifiedQuote(yes, { ...trade, orders: [2n] }, options)
  assert.deepEqual(supplied.orders, [2n])
  options.ids = [1n, 2n, 2n]
  const q = await axisVerifiedQuote(yes, trade, options)
  assert.deepEqual([q.orders, q.sold, q.bought, q.complete], [[2n], 500_000n, 2_449_999n, true])
  // The stored bid is one inverse price unit worse than the exact 0.49 sell limit.
  const tight = await axisVerifiedQuote(yes, { ...trade, tick: 490 }, options)
  assert.deepEqual([tight.orders, tight.complete], [[], false])
  await assert.rejects(axisVerifiedQuote(yes, { ...trade, expires: t }, options), /expir/i)
  intercept((_c, method, _a, r) => (method === 'allowance' ? { ...r, value: 0n } : r))
  assert.deepEqual((await axisVerifiedQuote(yes, trade, options)).orders, [])
})

test('per-maker rounding cannot silently consume USDC reserved for other orders', async () => {
  const { options, orders } = fixture()
  options.ids = [1n, 3n]
  orders.set(1n, { ...ask, amount: 250_001n })
  orders.set(3n, { ...ask, id: 3n, amount: 249_999n })
  const trade = {
    trader: id(8),
    buy: true,
    kind: 'fok',
    tick: 510,
    lots: 500n,
    now: t,
    approveUntil: 300,
    reservedSpend: 10n,
  }
  await assert.rejects(axisVerifiedQuote(yes, trade, options), /budget/i)
  const q = await axisVerifiedQuote(yes, { ...trade, tick: 511 }, options)
  assert.deepEqual([q.sold, q.bought], [2_550_001n, 500_000n])
  orders.delete(3n)
  await assert.rejects(axisVerifiedQuote(yes, { ...trade, kind: 'limit', nonce: 1n }, options), /budget/i)
})

test('a bid is unavailable if the intermediary cannot receive USDC from the maker', async () => {
  const { options, intercept } = fixture()
  intercept((c, m, a, r) =>
    c === usd && m === 'authorized' && a[0] === AXIS_TESTNET ? { ...r, value: false } : r,
  )
  await assert.rejects(index(options), /authorized/i)
})

test('list each missing pair once, never re-sponsor an existing market, preserve earlier allowance', async () => {
  const { options, intercept } = fixture()
  assert.deepEqual(await axisListings(yes, no, maker, options), [])
  intercept((_c, m, a, r) => (m === 'market' && a[0] === vault.no ? { ...r, value: null } : r))
  const calls = await axisListings(yes, no, maker, options)
  assert.deepEqual(calls.map(args), [[maker, vault.no, usd, 9000n]])
  await assert.rejects(axisListings(yes, yes, maker, options))
  const other = axisPair(AXIS_TESTNET, { token: usd, scale: 10n }, { ...vault, yes: id(6), no: id(7) }, 'no')
  await assert.rejects(axisListings(yes, other, maker, options))
  const order = {
    trader: maker,
    kind: 'limit',
    buy: true,
    tick: 490,
    lots: 500n,
    now: t,
    nonce: 9n,
    approveUntil: 500,
    reservedSpend: 99n,
  }
  assert.equal(args(axisTrade(yes, order)).at(-1).amount, 2_450_099n)
  assert.throws(() => axisTrade(yes, { ...order, reservedSpend: -1n }))
  assert.throws(() => axisTrade(yes, { ...order, reservedSpend: 1n << 127n }))
})

test('archive, selling liabilities and insufficient receiving trustline headroom remove depth', async () => {
  for (const edit of [
    (state) => state.until.set(1n, 122),
    (state) => state.until.delete(2n),
    (state) => state.lines.delete(maker),
    (state) => {
      state.lines.get(maker).available = bid.amount - 1n
    },
    (state) => {
      state.lines.get(maker).room = 2_549_999n
    },
  ]) {
    const { options } = fixture()
    const storage = await options.source.storage()
    edit(storage.value)
    options.source.storage = async () => storage
    const { s, midWad } = await index(options)
    assert.deepEqual([s.valid, midWad], [false, null])
  }
})

test('an omitted best order cannot change the funding of any returned order', async () => {
  const { options, orders } = fixture()
  orders.set(1n, { ...ask, amount: 250_000n })
  orders.set(3n, { ...ask, id: 3n, price: 520n * CENT })
  const { s, midWad } = await index(options)
  assert.equal(midWad, 50n * CENT)
  assert.equal(s.priceWad, 5025n * 10n ** 14n)
  const hidden = await index({ ...options, ids: [2n, 3n] })
  assert.equal(hidden.midWad, 505n * 10n ** 15n)
  assert.equal(hidden.s.askLots, 500n)
})

test('candidate pagination terminates on a short page and rejects cursor loops', async () => {
  const { options, seen } = fixture()
  const first = Array.from({ length: 50 }, () => ({ id: '1', cursor: 'opaque' }))
  options.get = async (url) =>
    Response.json(url.searchParams.get('cursor') === 'opaque' ? [{ id: '2' }] : first)
  assert.equal((await index(options)).s.valid, true)
  assert.equal(seen.length, 2)
  options.get = async () => Response.json(first)
  await assert.rejects(index(options), /cursor/)
})

test('only candidate IDs come from HTTP, every distinct ID is checked, depth uses chain amounts', async () => {
  const { options, seen } = fixture()
  const { s, now, midWad } = await index(options)
  assert.deepEqual(seen.sort(), [1n, 2n, 3n])
  assert.deepEqual(now, { sequence: 123, time: t })
  assert.equal(s.valid, true)
  assert.deepEqual(
    [s.bidWad, s.askWad, s.bidLots, s.askLots, s.priceWad, midWad],
    [49n * CENT, 51n * CENT, 500n, 500n, 50n * CENT, 50n * CENT],
  )
  await assert.rejects(axisIndex(no, 500n, 5n * CENT, options), /YES/)
})

test('failed API is unavailable, caller-provided IDs still require on-chain orders, malformed pages fail closed', async () => {
  const { options } = fixture()
  options.get = async () => {
    throw Error('offline')
  }
  await assert.rejects(index(options), /offline/)
  await assert.rejects(
    axisQuote(AXIS_TESTNET_API, yes, { now: t, buy: true, tick: 500, lots: 550n }, options.get),
    /offline/,
  )
  assert.equal((await index({ ...options, ids: [2n, 1n, 1n] })).s.valid, true)
  for (const response of [
    new Response(null, { status: 503 }),
    Response.json([{ id: 1 }]),
    Response.json([{ id: String(1n << 128n) }]),
    Response.json({}),
  ]) {
    options.get = async () => response
    await assert.rejects(index(options))
  }
  await assert.rejects(index({ ...options, ids: [-1n] }))
})

test('crossed, thin, stale, expired and foreign books cannot produce an INDEX', async () => {
  const { options, orders } = fixture()
  for (const [change, reason] of [
    [{ amount: 499999n }, 'INSUFFICIENT_DEPTH'],
    [{ expires: t }, 'INSUFFICIENT_DEPTH'],
    [{ selling: vault.no }, 'INSUFFICIENT_DEPTH'],
    [{ price: 480n * CENT }, 'CROSSED_BOOK'],
    [{ price: 550n * CENT }, 'EXCESSIVE_SPREAD'],
  ]) {
    orders.set(1n, { ...ask, ...change })
    const { s, midWad } = await index(options)
    assert.deepEqual([s.valid, s.reason, s.priceWad, midWad], [false, reason, 0n, null])
  }
  orders.set(1n, { ...ask, id: 7n })
  await assert.rejects(index(options), /order/i)
  orders.set(1n, ask)
  await assert.rejects(index({ ...options, clock: () => t + 90n }), /stale/i)
})

test('funds shared across a maker’s orders are counted only once and cannot be invented by API order', async () => {
  for (const short of ['balance', 'allowance']) {
    const { options, orders, intercept } = fixture()
    orders.set(3n, { ...ask, id: 3n, price: 520n * CENT })
    intercept((c, m, _a, r) => (m === short && c === vault.yes ? { ...r, value: 500_000n } : r))
    const { s } = await index({ ...options, ids: [3n, 2n, 1n] })
    assert.equal(s.askLots, 500n)
    assert.equal(s.askWad, 51n * CENT)
    intercept((c, m, _a, r) => (m === short && c === vault.yes ? { ...r, value: 0n } : r))
    assert.equal((await index(options)).s.valid, false)
  }
})

test('frozen AXIS, unlisted pairs, missing or stale price cache, mixed ledgers and RPC failure refuse a snapshot', async () => {
  for (const [method, value] of [
    ['frozen', true],
    ['market', null],
  ]) {
    const { options, intercept } = fixture()
    intercept((_c, m, _a, r) => (m === method ? { ...r, value } : r))
    await assert.rejects(axisVerifiedBook(yes, options), /frozen|market/i)
  }
  const { options, intercept } = fixture()
  const cache = (timestamp) => async () => ({
    ledger: 123,
    value: timestamp === null ? null : { timestamp, price: 1n, decimals: 14 },
  })
  for (const time of [null, t + 1n, t - 259201n]) {
    options.source.cache = cache(time)
    await assert.rejects(index(options), /cache/i)
  }
  options.source.cache = cache(t - 259200n)
  assert.equal((await index(options)).s.valid, true)
  intercept((_c, m, _a, r) => (m === 'allowance' ? { ...r, ledger: 122 } : r))
  await assert.rejects(index(options), /ledger/i)
  options.source.read = async () => {
    throw Error('RPC offline')
  }
  await assert.rejects(index(options), /RPC offline/)
})

/** The fixture behind a slow connection: every answer takes one tick, and a ledger closes every `perLedger` ticks. */
function slow(perLedger) {
  const f = fixture(), { read, latest, cache, storage } = f.options.source
  let tick = 0, waiting = []
  const log = [] // the questions of each round
  const later = (name, make) => new Promise((resolve, reject) => {
    if (!waiting.length) setTimeout(() => {
      const round = waiting
      waiting = []
      tick++
      const ledger = 123 + Math.floor(tick / perLedger)
      log.push(round.map((w) => w.name))
      for (const w of round) w.make().then((v) => w.resolve({ v, ledger }), w.reject)
    }, 0)
    waiting.push({ name, make, resolve, reject })
  })
  const at = async (name, make) => { const { v, ledger } = await later(name, make); return { ...v, ledger } }
  f.options.source = {
    read: (c, m, ...p) => at([c, m, ...p].join(), () => read(c, m, ...p)),
    cache: (a) => at('cache', () => cache(a)),
    // Every order is paid up well past the ledgers of the test, and every maker has a USDC line.
    storage: (rows) => at('storage', async () => {
      const { value } = await storage(rows), line = value.lines.get(maker)
      return { value: { until: new Map(rows.map((o) => [o.id, 9_999])), lines: new Map(rows.map((o) => [o.owner, { ...line }])) } }
    }),
    latest: async () => { const { v, ledger } = await later('latest', () => latest()); return { ...v, sequence: ledger } },
  }
  return { ...f, log }
}

test('a snapshot asks everything at once after its first round of discovery, and still from one ledger', async () => {
  const f = slow(1000)
  const first = await axisIndex(yes, 500n, 50n * 10n ** 15n, f.options), discovery = f.log.length
  assert.ok(discovery >= 5, `took ${discovery} rounds`)
  const second = await axisIndex(yes, 500n, 50n * 10n ** 15n, f.options)
  assert.equal(f.log.length - discovery, 1)
  assert.deepEqual(second.s, first.s)
  assert.equal(new Set(f.log.at(-1)).size, f.log.at(-1).length) // nothing is asked twice
})

test('when a ledger closes midway, the retry fits inside the next one', async () => {
  const f = slow(3) // too short for discovery, which needs five rounds or more
  const { now, s } = await axisIndex(yes, 500n, 50n * 10n ** 15n, f.options)
  assert.equal(s.valid, true)
  assert.ok(now.sequence > 123)
})

test('only the questions are remembered: a changed book gives the new price, a new order is found, a gone one is dropped', async () => {
  const f = slow(1000)
  const before = await axisVerifiedBook(yes, f.options)
  assert.deepEqual(before.orders.map((o) => o.id).sort(), [1n, 2n])
  f.orders.set(1n, { ...ask, price: 520n * CENT })
  const moved = await axisVerifiedBook(yes, f.options)
  assert.equal(moved.orders.find((o) => o.id === 1n).price, 520n * CENT)
  f.orders.delete(1n)
  f.orders.set(3n, { ...ask, id: 3n, owner: StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 8)), price: 530n * CENT })
  const changed = await axisVerifiedBook(yes, f.options)
  assert.deepEqual(changed.orders.map((o) => o.id).sort(), [2n, 3n])
})

test('a refused answer that is no longer needed does not spoil the snapshot, one that is needed does', async () => {
  const f = slow(1000), { read } = f.options.source
  await axisVerifiedBook(yes, f.options)
  f.orders.delete(2n) // the maker's USDC no longer matters
  f.options.source.read = (c, m, ...p) => c === usd && m === 'balance' ? Promise.reject(new Error('busy')) : read(c, m, ...p)
  assert.deepEqual((await axisVerifiedBook(yes, f.options)).orders.map((o) => o.id), [1n])
  f.orders.set(2n, bid)
  await assert.rejects(axisVerifiedBook(yes, f.options), /busy/)
})

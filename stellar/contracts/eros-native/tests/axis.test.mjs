// Run from the repository root with node --test stellar/contracts/eros-native/tests/axis.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import {
  AXIS_TESTNET_API,
  AXIS_TESTNET,
  axisPair,
  axisOrderId,
  axisTrade,
  axisCancel,
  axisRevoke,
  axisSubsidize,
  axisQuote,
  axisTransaction,
} from '../../../clients/src/axis.ts'

const { Account, Networks, StrKey, scValToNative } = createRequire(
  new URL('../../../clients/package.json', import.meta.url),
)('@stellar/stellar-sdk')
const contract = (n) => StrKey.encodeContract(Buffer.alloc(32, n))
const maker = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI'
const vault = { yes: contract(1), no: contract(2), target: contract(3), scheduled_t: 10000n, resolved: false }
const config = { token: contract(4), scale: 10n }
const yes = axisPair(AXIS_TESTNET, config, vault, 'yes')
const no = axisPair(AXIS_TESTNET, config, vault, 'no')
const sell = {
  trader: maker,
  buy: false,
  kind: 'limit',
  tick: 540,
  lots: 1500n,
  nonce: 12345n,
  approveUntil: 500,
  now: 500n,
}
const args = (call) =>
  call.operation.body.invokeHostFunctionOp.hostFunction.invokeContract.args.map((x) => scValToNative(x))

test('limit sells and buys use six-decimal claims, scaled USDC, finite approvals and scheduled expiry', () => {
  assert.equal(axisOrderId(maker, 12345n), 104716339259087188276464058217096427616n)
  const a = axisTrade(yes, sell)
  assert.deepEqual(args(a), [
    1,
    1,
    maker,
    1_500_000n,
    vault.yes,
    config.token,
    5_400_000_000_000_000_000n,
    [],
    12345n,
    10000n,
    { amount: 1_500_000n, asset: vault.yes, live_until: 500 },
  ])
  const b = axisTrade(no, { ...sell, buy: true, kind: 'fok', orders: [4n] })
  assert.deepEqual(args(b), [
    2,
    3,
    maker,
    1_500_000n,
    config.token,
    vault.no,
    5_400_000_000_000_000_000n,
    [4n],
    0n,
    0n,
    { amount: 8_100_000n, asset: config.token, live_until: 500 },
  ])
  assert.equal(args(axisTrade(yes, { ...sell, approveUntil: undefined }))[10], null)
  assert.equal(args(axisTrade(no, { ...sell, kind: 'ioc', orders: [2n] }))[1], 2)
  const tx = axisTransaction(new Account(maker, '8'), Networks.TESTNET, a, 9900n, '100')
  assert.throws(() => axisTransaction(new Account(maker, '8'), 'different network', a, 9900n, '100'))
  assert.throws(() => axisPair(contract(6), config, vault, 'yes'))
  assert.equal(tx.signatures.length, 0)
  assert.equal(tx.operations.length, 1)
  assert.equal(BigInt(tx.timeBounds.maxTime), 9999n)
  assert.throws(() => axisTransaction(new Account(maker, '8'), Networks.TESTNET, a, 10000n, '100'))
})

test('reject unresolved bindings, expired trading, overflow, invalid ticks and bad maker lists', () => {
  for (const edit of [{ target: undefined }, { resolved: true }, { no: vault.yes }, { yes: config.token }]) {
    assert.throws(() => axisPair(AXIS_TESTNET, config, { ...vault, ...edit }, 'yes'))
  }
  for (const edit of [
    { tick: 0 },
    { tick: 1000 },
    { tick: 520.1 },
    { lots: 0n },
    { lots: 1n << 64n },
    { now: 10000n },
    { expires: 10001n },
    { expires: 500n },
    { nonce: -1n },
    { kind: 'ioc' },
    { orders: [1n, 1n] },
    { orders: [-1n] },
    { approveUntil: 0 },
  ]) {
    assert.throws(() => axisTrade(yes, { ...sell, ...edit }))
  }
  assert.throws(() => axisSubsidize(yes, maker, 0n))
  assert.throws(() => axisCancel(AXIS_TESTNET, maker, []))
  assert.deepEqual(args(axisCancel(AXIS_TESTNET, maker, [1n])), [
    maker,
    [{ amount: 0n, price: 0n, expires: 0n, id: 1n }],
    [],
  ])
  assert.deepEqual(args(axisRevoke(yes, maker, false)), [
    maker,
    [],
    [{ amount: 0n, asset: vault.yes, live_until: 0 }],
  ])
})

test('one-hop quote uses exact integer limits, validates assets and never changes the signed price', async () => {
  const q = {
    status: 'success',
    direction: 'strict_send',
    sellingAsset: vault.yes,
    buyingAsset: config.token,
    paths: [
      {
        path: [
          {
            selling: vault.yes,
            buying: config.token,
            orders: ['123', '456'],
            worstPrice: '185185185185185185',
          },
        ],
      },
    ],
  }
  const get = async (url) => {
    assert.equal(url.searchParams.get('maxPrice'), '185185185185185185')
    assert.equal(url.searchParams.get('direct'), 'true')
    assert.equal(url.searchParams.get('amount'), '1500000')
    return Response.json(q)
  }
  await assert.rejects(axisQuote('https://example.invalid', yes, sell, get))
  const quote = () => axisQuote(AXIS_TESTNET_API, yes, sell, get)
  assert.deepEqual(await quote(), [123n, 456n])
  q.paths[0].path[0].worstPrice = '185185185185185186'
  await assert.rejects(quote)
  q.paths[0].path[0].worstPrice = '185185185185185185'
  q.paths[0].path[0].selling = vault.no
  await assert.rejects(quote)
  q.status = 'unfeasible'
  assert.deepEqual(await quote(), [])
})

test('buy quotes require exact output units and retain the taker limit', async () => {
  const order = { ...sell, buy: true, kind: 'fok' }
  const q = {
    status: 'success',
    direction: 'strict_receive',
    sellingAsset: config.token,
    buyingAsset: vault.no,
    paths: [
      {
        path: [{ selling: config.token, buying: vault.no, orders: ['9'], worstPrice: '5300000000000000000' }],
      },
    ],
  }
  const get = async (url) => {
    assert.equal(url.searchParams.get('direction'), 'strict_receive')
    assert.equal(url.searchParams.get('amount'), '1500000')
    assert.equal(url.searchParams.get('maxPrice'), '5400000000000000000')
    return Response.json(q)
  }
  const quote = () => axisQuote(AXIS_TESTNET_API, no, order, get)
  const orders = await quote()
  assert.deepEqual(orders, [9n])
  assert.equal(args(axisTrade(no, { ...order, orders }))[6], 5_400_000_000_000_000_000n)
  for (const list of [['9', '9'], ['-1'], ['0.5'], [Number.MAX_VALUE], [(1n << 128n).toString()]]) {
    q.paths[0].path[0].orders = list
    await assert.rejects(quote)
  }
})

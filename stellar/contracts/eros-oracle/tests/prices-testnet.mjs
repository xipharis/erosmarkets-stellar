// Read-only testnet provider diagnostics. No listing, key or transaction submission.
// https://developers.stellar.org/docs/data/oracles/oracle-providers
// https://docs.chain.link/data-feeds/stellar/using-data-feeds-off-chain
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const {
  Account,
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal: sc,
  scValToNative,
  rpc,
  xdr,
} = createRequire(new URL('../../../clients/package.json', import.meta.url))('@stellar/stellar-sdk')
const reflector = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63'
const adapter = 'CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3'
const redstone = 'CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L'
const chainlink = 'CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4'
const btc = xdr.ScVal.scvBytes(
  Buffer.from('01a0b4d920000332000000000000000000000000000000000000000000000000', 'hex'),
)
const symbol = sc(['Other', 'BTC'], { type: ['symbol', 'symbol'] })
const u32 = (n) => sc(n, { type: 'u32' })
const u64 = (n) => sc(n, { type: 'u64' })
const server = new rpc.Server('https://soroban-testnet.stellar.org', { timeout: 15000 })
assert.equal((await server.getNetwork()).passphrase, Networks.TESTNET)
const ledger = await server.getLatestLedger()
const t = BigInt(ledger.closeTime)
console.log('Stellar testnet', ledger.sequence, t)
const read = async (id, fn, ...args) => {
  const a = new Account(Address.account(new Uint8Array(32)).toString(), '0')
  const tx = new TransactionBuilder(a, { networkPassphrase: Networks.TESTNET, fee: '100' })
    .addOperation(new Contract(id).call(fn, ...args))
    .setTimeout(60)
    .build()
  const r = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(r) || !r.result) throw Error(fn + ' ' + r.error?.slice(0, 200))
  return scValToNative(r.result.retval)
}
const [dp, resolution, retention, base, latest] = await Promise.all(
  ['decimals', 'resolution', 'history_retention_period', 'base', 'lastprice'].map((fn) =>
    read(reflector, fn, ...(fn === 'lastprice' ? [symbol] : [])),
  ),
)
assert.equal(dp, 14)
assert.equal(resolution, 300)
assert.deepEqual(base, ['Other', 'USD'])
assert(latest.price > 0n)
console.log('Reflector', dp, resolution, retention, base, latest)
for (const hours of [6n, 12n, 18n, 23n, 25n]) {
  const at = ((t - hours * 3600n) / BigInt(resolution)) * BigInt(resolution)
  const v = await read(reflector, 'price', symbol, u64(at))
  console.log('Reflector', hours, 'hours ago', at, v)
  if (v) {
    assert.equal(v.timestamp, at)
    assert(v.price > 0n)
  }
}
const [redDp, feed, point] = await Promise.all(
  ['decimals', 'feed_id', 'read_price_data'].map((fn) => read(redstone, fn)),
)
assert.equal(redDp, 8n)
assert.equal(feed, 'BTC')
assert(point.price > 0n && point.package_timestamp > 0n && point.write_timestamp >= point.package_timestamp)
console.log('RedStone', redDp, feed, point, 'age ms at initial ledger', t * 1000n - point.package_timestamp)
for (const n of [1, 16, 64, 256, 1024]) {
  const data = await read(adapter, 'read_price_history', sc('BTC', { type: 'string' }), u32(n))
  assert(data.length > 0 && data.length <= n)
  const times = data.map((d) => d.package_timestamp).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  console.log(
    'RedStone history',
    n,
    data.length,
    times[0],
    times.at(-1),
    'oldest age ms at initial ledger',
    t * 1000n - times[0],
    'span ms',
    times.at(-1) - times[0],
  )
}
const decimals = await read(chainlink, 'decimals', btc)
const round = await read(chainlink, 'latest_round', btc, u32(18))
assert.equal(decimals, 18)
assert(round.answer > 0n && round.round_id > 0n && round.timestamp > 0n)
const age = t - round.timestamp
console.log(
  'Chainlink',
  decimals,
  round,
  'age seconds at initial ledger',
  age,
  'within 5 min',
  age >= 0n && age <= 300n,
  'within 10 min',
  age >= 0n && age <= 600n,
)
assert.deepEqual(await read(chainlink, 'get_round', btc, u64(round.round_id), u32(18)), round)

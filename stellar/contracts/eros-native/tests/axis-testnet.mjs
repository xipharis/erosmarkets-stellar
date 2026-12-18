// Optional read-only integration check. Run from stellar/clients with tsx.
// Only a labelled dummy market from the public testnet manifest is eligible.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import {
  AXIS_TESTNET as axis,
  AXIS_TESTNET_API,
  axisPair,
  axisListings,
  axisVerifiedBook,
  axisVerifiedQuote,
  axisIndex,
  axisQuote,
  axisTrade,
} from '../../../clients/src/axis.ts'
import { HORIZON_URL, RPC_URL, PASSPHRASE, USDC_CONTRACT, XRF } from '../../../clients/src/network.ts'

const { Account, Address, Contract, Networks, TransactionBuilder, rpc, scValToNative, xdr } = createRequire(
  new URL('../../../clients/package.json', import.meta.url),
)('@stellar/stellar-sdk')
const manifest = JSON.parse(
  readFileSync(new URL('../../../deployments/testnet.json', import.meta.url), 'utf8'),
)
const m = manifest.markets[process.argv[2] ?? 'dummy-yes']
assert.equal(manifest.network, 'testnet')
assert.equal(PASSPHRASE, Networks.TESTNET)
assert.equal(m.dummy, true)
assert.match(m.question, /DUMMY/i)
const root = manifest.steps['deploy:native'].address
const server = new rpc.Server(RPC_URL, { timeout: 10000 })
assert.equal((await server.getNetwork()).passphrase, Networks.TESTNET)
const sender = Address.account(new Uint8Array(32)).toString()
async function read(id, method, ...args) {
  const tx = new TransactionBuilder(new Account(sender, '0'), { networkPassphrase: PASSPHRASE, fee: '100' })
    .addOperation(new Contract(id).call(method, ...args))
    .setTimeout(60)
    .build()
  const r = await server.simulateTransaction(tx)
  assert.ok(rpc.Api.isSimulationSuccess(r) && r.result && !rpc.Api.isSimulationRestore(r), method)
  return scValToNative(r.result.retval)
}
const mid = xdr.ScVal.scvBytes(Buffer.from(m.id, 'hex'))
const [cfg, vault, terms, frozen] = await Promise.all([
  read(root, 'config'),
  read(root, 'vault', mid),
  read(axis, 'config'),
  read(axis, 'frozen'),
])
assert.equal(frozen, false)
assert.deepEqual(
  [cfg.token, cfg.scale, vault.yes, vault.no, vault.scheduled_t],
  [USDC_CONTRACT, 10n, m.yes, m.no, BigInt(m.tau)],
)
const [yes, no] = ['yes', 'no'].map((side) => axisPair(axis, cfg, vault, side))
const [target, fee] = await Promise.all([
  read(vault.target, 'outcome_state', mid),
  read(terms.oracle, 'fee_config'),
])
assert.equal(target.halted, false)
assert.equal(target.final_outcome, 0)
assert.equal(fee[1][0], XRF.contractId(PASSPHRASE))
assert.equal(terms.market_listing_fee, fee[1][1] * BigInt(terms.listing_min_days))
console.log('DUMMY AXIS testnet', terms, 'frozen', frozen)
const amount = terms.market_listing_fee * 2n
const params = new URLSearchParams({
  source_assets: 'native',
  destination_asset_type: 'credit_alphanum4',
  destination_asset_code: XRF.getCode(),
  destination_asset_issuer: XRF.getIssuer(),
  destination_amount: String(amount / 10000000n) + '.' + String(amount % 10000000n).padStart(7, '0'),
})
const response = await fetch(HORIZON_URL + '/paths/strict-receive?' + params, {
  signal: AbortSignal.timeout(10000),
})
assert.ok(response.ok)
const paths = (await response.json())._embedded.records
console.log('XLM to XRF testnet quote for both fees', paths[0] ?? 'No path available')
assert.deepEqual(await axisListings(yes, no, sender), [])
const rule = JSON.parse(m.indexRules)
assert.deepEqual(
  [rule.rule, rule.axis, rule.yes, rule.collateral],
  ['eros-axis-yes-v1', axis, yes.outcome, cfg.token],
)
const index = await axisIndex(yes, BigInt(rule.depthNLots), BigInt(rule.maxSpreadWad))
console.log('DUMMY YES INDEX', index)
assert.ok(index.s.valid, index.s.reason)
for (const pair of [yes, no]) {
  const order = { trader: sender, buy: true, kind: 'ioc', tick: 550, lots: 500n, now: index.now.time }
  const ids = await axisQuote(AXIS_TESTNET_API, pair, order)
  const { orders, now } = await axisVerifiedBook(pair, { ids })
  const active = orders.filter((o) => o.selling === pair.outcome && o.price <= 5500000000000000000n)
  assert.ok(active.length > 0, 'No eligible dummy asks at the test limit')
  const call = axisTrade(pair, { ...order, now: now.time, orders: active.map((o) => o.id) })
  console.log(
    'DUMMY',
    pair.side,
    now.sequence,
    active.length,
    'eligible asks, unsigned',
    call.operation.body.invokeHostFunctionOp.hostFunction.invokeContract.functionName.toString(),
  )
  for (const buy of [true, false]) {
    const request = { ...order, buy, tick: buy ? 550 : 450, now: now.time }
    const quote = await axisVerifiedQuote(pair, request, buy ? { ids } : {})
    assert.ok(quote.complete && quote.orders.length > 0)
    assert.equal(buy ? quote.bought : quote.sold, request.lots * 1000n)
    const take = axisTrade(pair, { ...request, now: quote.now.time, orders: quote.orders })
    const args = take.operation.body.invokeHostFunctionOp.hostFunction.invokeContract.args
    assert.deepEqual(scValToNative(args[7]), quote.orders)
    console.log(
      'DUMMY',
      pair.side,
      buy ? 'buy' : 'sell',
      quote.now.sequence,
      'sold / bought',
      quote.sold,
      quote.bought,
    )
  }
}

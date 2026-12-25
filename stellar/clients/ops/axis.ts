// AXIS calls for the operator: build (axis.ts), simulate, sign, send.
import { Account, Address, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk'
import { axisTransaction, type AxisCall, type AxisPair } from '../src/axis.ts'
import { WAD, type AxisOrder } from '../src/axis-book.ts'
import { PASSPHRASE } from '../src/network.ts'
import { confirmed, inTurn, patiently, retry, server, submit } from './chain.ts'

const now = () => BigInt(Math.floor(Date.now() / 1000))

export const axisSend = (by: Keypair, call: AxisCall) => inTurn(by.publicKey(), async () => {
  const source = await retry(() => server.getAccount(by.publicKey()))
  const ready = await patiently(() => server.prepareTransaction(axisTransaction(source, PASSPHRASE, call, now(), '1000000')))
  ready.sign(by)
  const sent = await server.sendTransaction(ready)
  if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') throw new Error(`AXIS refused the transaction: ${sent.status}`)
  const done = await confirmed(sent.hash)
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`AXIS transaction ${sent.hash} ${done.status}`)
  return { hash: sent.hash, value: done.returnValue ? scValToNative(done.returnValue) : null }
})

/** Simulate a read-only AXIS call. */
export async function axisRead(source: string, call: AxisCall) {
  const r = await server.simulateTransaction(axisTransaction(new Account(source, '0'), PASSPHRASE, { ...call, deadline: undefined }, now(), '100'))
  if (rpc.Api.isSimulationError(r)) throw new Error(`AXIS read failed: ${r.error}`)
  return r.result ? scValToNative(r.result.retval) : null
}

const api = 'https://demo-api.axis.markets'
type Row = { id: string; owner: string; selling: string; buying: string; price: string; amount: string; backed: string; status: string }

type Order = AxisOrder & { amount: bigint }
const seen = new Map<string, { at: number; orders: Promise<Order[]> }>()

/** One wallet's live orders in one pair, from the public API. The API limits how often it is asked, so one answer for
 * the whole wallet serves every pair for a few seconds. */
export async function axisOrders(pair: AxisPair, owner: string) {
  let hit = seen.get(owner)
  if (!hit || Date.now() - hit.at > 5000) {
    hit = { at: Date.now(), orders: ownOrders(owner) }
    seen.set(owner, hit)
    hit.orders.catch(() => seen.delete(owner))
  }
  const assets = [pair.outcome, pair.collateral]
  return (await hit.orders).filter((o) => assets.includes(o.selling) && assets.includes(o.buying))
}

async function ownOrders(owner: string) {
  const out: Order[] = []
  for (let cursor = ''; ;) {
    const q = new URLSearchParams({ owner, limit: '200', ...(cursor ? { cursor } : {}) })
    const r = await fetch(`${api}/order?${q}`, { signal: AbortSignal.timeout(10_000) })
    if (!r.ok) throw new Error(`AXIS orders ${r.status}`)
    const rows = await r.json() as (Row & { cursor: string })[]
    if (!Array.isArray(rows)) throw new Error('AXIS orders: unexpected reply')
    for (const o of rows) if (o.status === 'ACTIVE' && o.owner === owner) out.push({ id: BigInt(o.id), owner: o.owner, selling: o.selling, buying: o.buying, price: BigInt(o.price), backed: BigInt(o.backed), amount: BigInt(o.amount) })
    if (rows.length < 200) return out
    cursor = rows.at(-1)!.cursor
  }
}

export async function tokenRead(source: string, token: string, fn: 'balance' | 'allowance', ...who: string[]): Promise<bigint> {
  const tx = new TransactionBuilder(new Account(source, '0'), { fee: '100', networkPassphrase: PASSPHRASE }).setTimeout(60)
    .addOperation(new Contract(token).call(fn, ...who.map((a) => Address.fromString(a).toScVal()))).build()
  const r = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(r) || !r.result) throw new Error(`Token ${fn} read failed`)
  return scValToNative(r.result.retval) as bigint
}

/** Let AXIS move up to `amount` of one token. The allowance covers every order in that token, so a maker sets it once. */
export function approve(by: Keypair, token: string, spender: string, amount: bigint, liveUntil: number) {
  return submit(by, [new Contract(token).call('approve', Address.fromString(by.publicKey()).toScVal(), Address.fromString(spender).toScVal(),
    nativeToScVal(amount, { type: 'i128' }), nativeToScVal(liveUntil, { type: 'u32' }))], true)
}

export interface Reprice { pair: AxisPair; id: bigint; buy: boolean; tick: number; lots: bigint }
/** Change price and size of standing orders, of any pairs, in one transaction. */
export function axisReprice(owner: string, orders: readonly Reprice[]): AxisCall {
  if (!orders.length) throw new Error('Nothing to reprice')
  const rows = orders.map(({ pair, ...o }) => {
    if (!Number.isInteger(o.tick) || o.tick < 1 || o.tick > 999 || o.lots <= 0n) throw new Error('Invalid quote')
    const cost = BigInt(o.tick) * pair.scale // collateral units per lot
    // A bid is stored as outcome per collateral, rounded up exactly as AXIS does for a new order.
    const price = o.buy ? (WAD * 1000n + cost - 1n) / cost : cost * (WAD / 1000n)
    return nativeToScVal({ amount: o.buy ? o.lots * cost : o.lots * 1000n, expires: pair.scheduledT, id: o.id, price }, {
      type: { amount: ['symbol', 'i128'], expires: ['symbol', 'u64'], id: ['symbol', 'u128'], price: ['symbol', 'i128'] } })
  })
  const { axis } = orders[0]!.pair, deadline = orders.map((o) => o.pair.scheduledT).reduce((a, b) => a < b ? a : b)
  return { axis, operation: new Contract(axis).call('update', Address.fromString(owner).toScVal(), xdr.ScVal.scvVec(rows), xdr.ScVal.scvVec([])), deadline }
}

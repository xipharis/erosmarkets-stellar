import { Horizon, Keypair, Operation, TransactionBuilder, contract, rpc, type xdr } from '@stellar/stellar-sdk'
import { unwrap, valueOf, withMargin } from '../src/contracts.ts'
import { lastLedger } from '../src/ledger.ts'
import { FRIENDBOT_URL, HORIZON_URL, PASSPHRASE, RPC_URL, USDC, UNITS_PER_ATOM } from '../src/network.ts'

export const server = new rpc.Server(RPC_URL, { timeout: 30_000 })
export const horizon = new Horizon.Server(HORIZON_URL)

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export async function retry<T>(f: () => Promise<T>, n = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await f() } catch (e) { if (i >= n) throw e; await sleep(1500 * i) }
  }
}

const lines = new Map<string, Promise<unknown>>()
/** One account's transactions carry consecutive numbers, so they go out one at a time. Different accounts do not wait. */
export function inTurn<T>(account: string, f: () => Promise<T>): Promise<T> {
  const mine = (lines.get(account) ?? Promise.resolve()).then(f, f)
  lines.set(account, mine.catch(() => {}))
  return mine
}

/** Repeat a simulation that the RPC was too busy to run. A contract's own refusal is final. */
export async function patiently<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await f() } catch (e) { if (i >= 4 || /HostError/.test(String((e as Error)?.message ?? e))) throw e; await sleep(1500 * i) }
  }
}

/** The last closed ledger: the only clock the contracts accept. */
export const ledger = () => lastLedger((method) => server[method]() as never)

/** Wait for a sent transaction. It has left our hands, so a failed question is asked again until the transaction is
 * found or can no longer be accepted. */
export async function confirmed(hash: string, validSecs = 120) {
  let problem = 'not found'
  for (const end = Date.now() + (validSecs + 15) * 1000; Date.now() < end; await sleep(500)) {
    try { const t = await server.getTransaction(hash); if (t.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return t } catch (e) { problem = String((e as Error)?.message ?? e).slice(0, 200) }
  }
  throw new Error(`Transaction ${hash} outcome unknown: ${problem}`)
}

/** Create and fund an account once. Friendbot answers 400 for one that already exists. */
export async function fund(address: string) {
  await retry(async () => {
    const r = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(address)}`)
    if (!r.ok && r.status !== 400) throw new Error(`Friendbot ${r.status}`)
  })
}

/** Sign, send and confirm classic operations, or one contract operation (simulated first). */
export const submit = (by: Keypair, ops: xdr.Operation[], soroban = false) => inTurn(by.publicKey(), () => submitNow(by, ops, soroban))
async function submitNow(by: Keypair, ops: xdr.Operation[], soroban: boolean) {
  const source = await retry(() => server.getAccount(by.publicKey()))
  const b = new TransactionBuilder(source, { fee: soroban ? '1000000' : '10000', networkPassphrase: PASSPHRASE }).setTimeout(120)
  for (const o of ops) b.addOperation(o)
  let tx = b.build()
  if (soroban) tx = await patiently(() => server.prepareTransaction(tx)) as typeof tx
  tx.sign(by)
  const sent = await server.sendTransaction(tx)
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') throw new Error(`Transaction refused: ${sent.status} ${JSON.stringify(sent.errorResult)}`)
  const done = await confirmed(sent.hash)
  if (done.status !== 'SUCCESS') throw new Error(`Transaction ${sent.hash} ${done.status}`)
  return { hash: sent.hash, value: done.returnValue }
}

/** The network's own explanation of a failed transaction. */
export async function reason(hash: string): Promise<string> {
  try {
    const r = await fetch(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash, xdrFormat: 'json' } }) })
    const events = (await r.json()).result.diagnosticEventsJson as { event: { body: { v0: { topics: { symbol?: string }[]; data: unknown } } } }[]
    const e = events.map((x) => x.event.body.v0).find((x) => x.topics[0]?.symbol === 'error')
    return e ? JSON.stringify(e.data).slice(0, 400) : 'no reason recorded'
  } catch { return 'reason unavailable' }
}

/** Send a contract call and return its hash and value. A call that would be refused is not sent.
 * Pass a function to allow one retry: if another transaction changed the state after our simulation, the network
 * rejects ours without effect ("outside of the footprint"), and a fresh simulation succeeds. */
export async function run<T>(call: Promise<contract.AssembledTransaction<T>> | (() => Promise<contract.AssembledTransaction<T>>)) {
  for (let left = typeof call === 'function' ? 1 : 0; ; left--) {
    const tx = await (typeof call === 'function' ? retry(call) : call) // building and simulating changes nothing, so a busy RPC may be asked again
    valueOf(tx)
    const ready = withMargin(tx)
    // The SDK's default is five minutes, all of which a lost transaction would hold up its market.
    ready.options.timeoutInSeconds = 60
    await ready.sign()
    const sent = await server.sendTransaction(ready.signed!), hash = sent.hash
    if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') throw new Error(`Transaction refused: ${sent.status} ${JSON.stringify(sent.errorResult ?? null)}`)
    const done = await confirmed(hash, 60), status = done.status
    if (done.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash, value: unwrap(tx.options.parseResultXdr(done.returnValue!)), time: BigInt(done.createdAt) }
    // Only a confirmed failure may be repeated. An unknown outcome may still land.
    if (left <= 0 || status !== 'FAILED') throw new Error(`Transaction ${hash} ${status} ${await reason(hash)}`)
  }
}

export async function usdcAtoms(address: string): Promise<bigint> {
  const a = await horizon.loadAccount(address)
  const b = a.balances.find((x) => 'asset_code' in x && x.asset_code === USDC.code && x.asset_issuer === USDC.issuer)
  return b ? BigInt(b.balance.replace('.', '')) / UNITS_PER_ATOM : 0n
}

/** Open the USDC trustline, then buy up to `usdc` with test XLM on the classic exchange. */
export async function buyUsdc(by: Keypair, usdc: string, maxXlm: string) {
  const { Asset } = await import('@stellar/stellar-sdk')
  return submit(by, [Operation.changeTrust({ asset: USDC }), Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(), sendMax: maxXlm, destination: by.publicKey(), destAsset: USDC, destAmount: usdc, path: [] })])
}

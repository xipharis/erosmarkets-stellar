// A trading bot that pays per request for market data, on Stellar testnet.
//   npx tsx examples/paid-data.ts [app URL]          (default http://localhost:3100)
// It makes a throwaway account in memory, finds the markets, buys the odds of one and the evidence behind another with
// x402, and checks what it bought against the chain. No key is read or saved.
import { readFileSync } from 'node:fs'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { Keypair } from '@stellar/stellar-sdk'
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from '@x402/fetch'
import { createEd25519Signer, STELLAR_TESTNET_CAIP2 } from '@x402/stellar'
import { ExactStellarScheme } from '@x402/stellar/exact/client'
import { buyUsdc, fund, horizon, retry, usdcAtoms } from '../ops/chain.ts'
import { connect, read, type ContractName } from '../src/contracts.ts'
import { USDC_CONTRACT } from '../src/network.ts'

const APP = process.argv[2] ?? 'http://localhost:3100'
const UNITS = 10_000_000n // seven decimals
const MOST_PER_REQUEST = UNITS / 500n, MOST_IN_TOTAL = UNITS / 200n // $0.002 and $0.005
const usd = (units: bigint) => `$${units / UNITS}.${String(units % UNITS).padStart(7, '0').replace(/0{1,4}$/, '')}`

type Entry = { id: string; slug: string; question: string; status: string; prices: string; urls: { odds: string; evidence: string } }
type Listing = { payments: { enabled: boolean; reason?: string; network: string; payTo: string; asset: { contract: string; amount: string } }; markets: Entry[] }
type Odds = { status: string; staleBecause: string[]; ledger: number; probability: string | null; axis: { bestBid: { price: string } | null; bestAsk: { price: string } | null }
  perp: Record<'index' | 'mark', { price: string | null }> & { index: { lastObservation: { price: string; ageSeconds: number } | null } } }
type Evidence = { outcome: string | null; path: string | null; evidence: { hash: string | null; uri: string | null }; claim: { text: string } | null
  dispute: { disputed: boolean; rejectedOutcomes: string[] }; timeline: { steps: { step: string; at: string; transaction: string }[] } }

// 1. Find the markets and the price. This is free.
const found = await fetch(new URL('/api/agent/markets', APP))
if (!found.ok) throw new Error(`${APP} answered ${found.status}`)
const { payments, markets } = await found.json() as Listing
if (!payments.enabled) throw new Error(`Payments are off: ${payments.reason}`)
if (payments.network !== STELLAR_TESTNET_CAIP2 || payments.asset.contract !== USDC_CONTRACT) throw new Error('This bot pays only in test USDC on Stellar testnet.')
console.log(`${markets.length} markets, ${usd(BigInt(payments.asset.amount))} per request`)
for (const m of markets) console.log(`  ${m.slug.padEnd(16)} ${m.status.padEnd(16)} prices ${m.prices}`)

// 2. A new account with a few cents of test USDC, bought with free test XLM.
const key = Keypair.random(), me = key.publicKey()
await fund(me)
const { hash: bought } = await buyUsdc(key, '0.05', '100')
console.log(`\naccount ${me}\nbought $0.05 of test USDC: ${bought}`)

// 3. A fetch that pays. It refuses another network, token or receiver, a high price, and more than the total.
let spent = 0n
const client = x402Client.fromConfig({
  schemes: [{ network: STELLAR_TESTNET_CAIP2, client: new ExactStellarScheme(createEd25519Signer(key.secret(), STELLAR_TESTNET_CAIP2)) }],
  spendControls: { maxAmountPerPayment: usd(MOST_PER_REQUEST) },
  policies: [(_version, offers) => offers.filter((o) => o.asset === USDC_CONTRACT && o.payTo === payments.payTo)],
}).onBeforePaymentCreation(async ({ selectedRequirements: { amount } }) => {
  if (spent + BigInt(amount) > MOST_IN_TOTAL) return { abort: true, reason: `this would pass the total limit of ${usd(MOST_IN_TOTAL)}` }
  spent += BigInt(amount) // counted when signed: a signed payment may settle even if the answer is lost
})
// A server may close an idle connection while the payment is being signed. Sending the same signed request again is safe:
// one signature can move the money only once.
const steadyFetch: typeof fetch = (input, init) => { const request = new Request(input, init); return retry(() => fetch(request.clone())) }
const payingFetch = wrapFetchWithPayment(steadyFetch, client)

async function buy<T>(url: string) {
  const r = await payingFetch(url), receipt = r.headers.get('payment-response')
  if (!r.ok || !receipt) throw new Error(`${url} answered ${r.status}: ${await r.text()}`)
  const { transaction } = decodePaymentResponseHeader(receipt)
  // The receipt is the seller's word. The network's own record of the transfer is the proof.
  const { records } = await retry(() => horizon.operations().forTransaction(transaction).call())
  const moved = records.flatMap((o) => 'asset_balance_changes' in o ? o.asset_balance_changes : []).find((c) => c.from === me && c.to === payments.payTo)
  if (!moved) throw new Error(`Transaction ${transaction} holds no payment from this account.`)
  return { data: await r.json() as T, paid: `paid ${moved.amount} USDC to ${moved.to}\n  https://stellar.expert/explorer/testnet/tx/${transaction}` }
}

// 4. Odds. The listing says whether prices are live, so a bot can wait instead of paying for old ones.
const open = markets.filter((m) => m.status === 'trading'), priced = open.find((m) => m.prices === 'live') ?? open[0]
if (priced) {
  const { data: o, paid } = await buy<Odds>(priced.urls.odds), last = o.perp.index.lastObservation
  console.log(`\n${priced.question}\n  ${o.status.toUpperCase()} at ledger ${o.ledger}: YES ${o.probability ?? 'has no price'} (bid ${o.axis.bestBid?.price ?? 'none'}, ask ${o.axis.bestAsk?.price ?? 'none'})`)
  console.log(`  perpetual: index ${o.perp.index.price ?? 'unavailable'}, mark ${o.perp.mark.price ?? 'unavailable'}; last observation ${last ? `${last.price}, ${last.ageSeconds} seconds old` : 'unknown'}`)
  for (const why of o.staleBecause) console.log(`  stale: ${why}`)
  console.log(`  ${paid}`)
}

// 5. Evidence, checked against the contracts of the reviewed deployment, not against addresses the seller gives.
const settled = markets.filter((m) => m.status === 'resolved').at(-1)
if (settled) {
  const { data: e, paid } = await buy<Evidence>(settled.urls.evidence)
  console.log(`\n${settled.question}\n  ${e.outcome} by ${e.path}${e.dispute.disputed ? `, after a dispute rejected ${e.dispute.rejectedOutcomes.join(' and ') || 'nothing'}` : ''}\n  evidence ${e.evidence.hash} ${e.evidence.uri ?? ''}`)
  for (const s of e.timeline.steps) console.log(`  ${s.at} ${s.step.padEnd(22)} ${s.transaction}`)
  console.log(`  ${paid}`)
  const { steps } = JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8')) as { steps: Record<string, { address: string }> }
  const at = <N extends ContractName>(n: N) => connect(n, steps[`deploy:${n}`]!.address), bytes = (hex: string | null) => Buffer.from((hex ?? '').replace(/^0x/, ''), 'hex')
  const onChain = await read(at('oracle').resolution({ market_id: bytes(settled.id) }))
  if ([null, 'YES', 'NO', 'INVALID'][onChain.outcome] !== e.outcome || !bytes(e.evidence.hash).equals(onChain.evidence_hash)) throw new Error('The evidence does not match the oracle contract.')
  if (e.claim && onChain.assertion_id) {
    const { claim_hash } = await read(at('venue').status_of({ assertion_id: onChain.assertion_id }))
    if (!Buffer.from(claim_hash).equals(keccak_256(new TextEncoder().encode(e.claim.text)))) throw new Error('The claim text does not match the hash the bond stands behind.')
  }
  console.log(`  checked: outcome, evidence hash${e.claim ? ' and claim text' : ''} match the contracts`)
}
console.log(`\nspent ${usd(spent)} of at most ${usd(MOST_IN_TOTAL)}; ${Number(await usdcAtoms(me)) / 1e6} USDC left`)

// Takes a market from its scheduled end to open claims. Every call here is permissionless except the
// layer 1 signatures. The contracts decide; this job only notices what is due and pays the fees.
import { Address, Contract, xdr } from '@stellar/stellar-sdk'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { read } from '../../src/contracts.ts'
import { State, type Report } from '../../src/gen/eros_oracle/types.ts'
import { networkId, oracleDigest, signAll } from '../../src/signing.ts'
import { retry, submit } from '../chain.ts'
import { addr, as, at, k, ledger, type Market, send, view } from '../context.ts'
import { evaluateFeed, mayAsk } from '../feed.ts'

/** Chainlink's published testnet forwarder. It delivers reports but does not check oracle-network signatures,
 * so the oracle also requires our own two-of-three reporter signatures inside the payload. */
export const CRE_FORWARDER = 'CC5OVNNU32FQAWHDWIGFUWYRLMPVERESM52S4IYC3MMETI2YDX3N674X'
const REQUEST_EVERY = 60n
const payer = 'attestor' as const // pays for resolution transactions

/** Send one layer 1 report through the forwarder: 45-byte header, 64-byte workflow metadata, then our payload. */
export async function deliverReport(report: Report) {
  const oracle = as('oracle', payer), set = await read(oracle.cre_metadata_suffix({ set_id: report.trust_set_id }))
  if (!set) throw new Error('This trust set does not accept forwarder reports')
  const spec = oracle.spec, value = spec.funcArgsToScVals('submit_signed_report', { report, signatures: [], relayer: undefined })[0]!
  const signatures = signAll(oracleDigest(at('oracle'), 'report', value), [k.reporter1, k.reporter2])
  const args = spec.funcArgsToScVals('submit_signed_report', { report, signatures, relayer: undefined })
  // The current oracle also binds version, network and oracle. The first testnet build, recognised by its empty
  // workflow metadata, takes the report and signatures only.
  const bound = [xdr.ScVal.scvU32(1), xdr.ScVal.scvBytes(networkId()), Address.fromString(at('oracle')).toScVal()]
  const payload = xdr.ScVal.scvVec([...(set.some((b) => b) ? bound : []), args[0]!, args[1]!]).toXDR()
  const header = Buffer.alloc(45)
  header[0] = 1
  Buffer.from(sha256(payload)).copy(header, 1) // execution id: the same report cannot be delivered twice
  header.writeUInt32BE(Number(report.observed_at), 33)
  header.writeUInt32BE(1, 37)
  header.writeUInt32BE(1, 41)
  const raw = Buffer.concat([header, Buffer.from(report.workflow_id), Buffer.from(set), payload])
  const sent = await submit(k[payer], [new Contract(CRE_FORWARDER).call('report', Address.fromString(addr(payer)).toScVal(), Address.fromString(at('oracle')).toScVal(),
    xdr.ScVal.scvBytes(raw), xdr.ScVal.scvBytes(Buffer.alloc(96)), xdr.ScVal.scvVec([]))], true)
  // The forwarder succeeds even when the oracle refuses the report, so ask the oracle.
  const { state } = await retry(() => read(oracle.resolution({ market_id: report.market_id })))
  if (state === State.L1Pending) throw new Error(`The oracle did not accept the report delivered in ${sent.hash}`)
  return sent.hash
}

export async function buildReport(m: Market, outcome: 1 | 2, lexeme: string, observedAt: bigint): Promise<Report> {
  const oracle = as('oracle', payer), r = await read(oracle.resolution({ market_id: m.id })), stored = await read(oracle.market({ market_id: m.id }))
  const trust = await read(oracle.trust_set({ set_id: r.trust_set_id }))
  return { market_id: m.id, observed_at: observedAt, outcome, spec_hash: stored.spec_hash, trust_set_id: r.trust_set_id,
    value_hash: keccak_256(new TextEncoder().encode(lexeme)), workflow_id: trust.cfg.workflow_ids[0]! }
}

export async function resolve(m: Market) {
  if (settled.has(m.hex)) return null
  const oracle = as('oracle', payer), id = { market_id: m.id }
  const [r, { time: now }] = await Promise.all([read(view('oracle').resolution(id)), ledger()])
  const did = async (what: string, tx: Promise<{ hash: string; value?: unknown }>) => { const t = await tx; return { did: what, tx: t.hash, value: t.value ?? null } }

  if (r.state === State.Final) return settle(m)
  if (r.void_deadline && now >= r.void_deadline) return did('void', send(payer, () => oracle.void_market(id)))
  if (r.state === State.Proposed && !r.assertion_id) return did('post claim', send(payer, () => oracle.assert_proposal(id)))
  if (r.state === State.Proposed || r.state === State.Disputed) {
    // Simulated first: "not ready" costs nothing.
    if (await read(oracle.finalize_market(id)) === 0) return null
    return did('finalize', send(payer, () => oracle.finalize_market(id)))
  }
  if (now < m.tau) {
    // Nobody answered an early check in time: put the market back to normal. Simulated first.
    if ((r.state === State.EarlyCheck || r.state === State.EarlyReview) && await read(oracle.expire_early(id))) return did('expire early check', send(payer, () => oracle.expire_early(id)))
    return null
  }
  if ([State.None, State.EarlyCheck, State.EarlyReview].includes(r.state)) return did('halt', send(payer, () => oracle.halt_scheduled(id)))
  const feed = (await read(oracle.market(id))).listing.feed
  if (r.state === State.L1Pending && feed.tag === 'Source' && now >= r.l1_observable_from) {
    if (!r.last_request_at) return did('request', send(payer, () => oracle.request_resolution(id)))
    const f = feed.values[0], ask = !m.manualReport && mayAsk(m.hex, new TextDecoder().decode(f.url_template), now), value = ask ? await evaluateFeed(f) : null
    if (value && value.outcome) {
      const report = await buildReport(m, value.outcome, value.lexeme, (await ledger()).time)
      return { did: 'layer 1 report', outcome: value.outcome, value: value.lexeme, tx: await deliverReport(report) }
    }
    if (now >= m.tau + BigInt(f.l1_timeout_secs)) return did('escalate to layer 2', send(payer, () => oracle.escalate_to_l2(id)))
    return value && now >= r.last_request_at + REQUEST_EVERY ? { waiting: value.code } : null
  }
  if ((r.state === State.L2Pending || r.state === State.Review) && await read(oracle.open_after_deadline(id)))
    return did('open to anyone', send(payer, () => oracle.open_after_deadline(id)))
  return null
}

const settled = new Set<string>()
/** After the final result: compute every payout in the vault, then let YES/NO tokens redeem. */
async function settle(m: Market) {
  if (settled.has(m.hex)) return null
  const id = { market_id: m.id }, engine = as('engine', payer), lens = as('lens', payer), native = as('native', payer), txs: string[] = []
  const s = await read(lens.settlement(id))
  if (!s.claims_enabled) {
    if (s.final_outcome === 3 && !s.invalid_price_ready) txs.push((await send(payer, () => engine.capture_invalid_price(id))).hash)
    for (const step of ['prepare_snapshot_chunk', 'prepare_payout_chunk'] as const) {
      for (let done = false; !done;) {
        const t = await send(payer, () => engine[step]({ ...id, max_accounts: 32n }))
        txs.push(t.hash)
        done = t.value.done
      }
    }
    for (let done = false; !done;) { const t = await send(payer, () => engine.finish_preparation(id)); txs.push(t.hash); done = t.value }
  }
  if (!(await read(native.vault(id))).resolved) txs.push((await send(payer, () => native.sync_resolution(id))).hash)
  settled.add(m.hex)
  const after = await retry(() => read(lens.settlement(id)))
  return txs.length ? { did: 'settled', outcome: after.final_outcome, claims: after.claims_enabled, payouts: after.total_trader_payout_atoms, txs } : null
}


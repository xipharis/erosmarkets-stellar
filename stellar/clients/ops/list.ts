// List one market from ops/markets/<slug>.json: its YES/NO tokens, the perp, the AXIS pairs and the reserve. Resumable.
//   npx tsx ops/list.ts <slug> [hours until the scheduled end, dummy markets only]
import { Asset, Operation, rpc } from '@stellar/stellar-sdk'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AXIS_TESTNET, axisPair, axisSubsidize, axisTransaction } from '../src/axis.ts'
import { connect, keySigner, read, type ContractName } from '../src/contracts.ts'
import { indexRules } from '../src/index-rules.ts'
import { ATOMS, PASSPHRASE, USDC_CONTRACT, XRF } from '../src/network.ts'
import { buyUsdc, horizon, retry, run, server, submit, usdcAtoms } from './chain.ts'
import { ROOT, keys, record, save, type Role } from './env.ts'
import { endOf, feedOf } from './market-file.ts'

const [slug, hours] = process.argv.slice(2)
if (!slug || !/^[a-z0-9-]+$/.test(slug)) throw new Error('usage: list.ts <slug> [hours]')
const m = JSON.parse(readFileSync(join(ROOT, 'clients/ops/markets', `${slug}.json`), 'utf8'))
const k = keys(), d = record()
const at = (n: ContractName) => d.steps[`deploy:${n}`]!.address as string
const as = <N extends ContractName>(n: N, r: Role) => connect(n, at(n), keySigner(k[r]))
const utf8 = (s: string) => new TextEncoder().encode(s)
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const unhex = (s: string) => new Uint8Array(Buffer.from(s, 'hex'))
const governance = k.governance.publicKey()

const e = d.markets[slug] ??= {}
const tx = (e.tx ??= {}) as Record<string, string>
async function step(name: string, f: () => Promise<{ hash: string }>) {
  if (tx[name]) return
  tx[name] = (await f()).hash
  save(d)
  console.log(`${slug} ${name}  ${tx[name]}`)
}

// Fixed on the first run, so a resumed run lists exactly the same market.
if (!e.id) {
  const now = Math.floor(Date.now() / 1000)
  const [latest, old] = await Promise.all([horizon.ledgers().order('desc').limit(1).call(), horizon.ledgers().order('desc').limit(200).call()])
  const a = latest.records[0]!, b = old.records.at(-1)!
  const pace = (Date.parse(a.closed_at) - Date.parse(b.closed_at)) / 1000 / (a.sequence - b.sequence)
  const tau = endOf(m, now, hours)
  Object.assign(e, { id: hex(sha256(utf8(`eros-stellar:${at('vault')}:${slug}`))), listedAt: now, tau, dummy: m.dummy === true,
    // A ledger that closes about half an hour before the end.
    ledger: a.sequence + Math.floor((tau - 1800 - now) / pace) })
  save(d)
}
const id = unhex(e.id as string), tau = Number(e.tau), question = (m.question as string).replace('{ledger}', String(e.ledger))
Object.assign(e, { question, rules: m.rules })
const oracle = as('oracle', 'governance'), native = as('native', 'governance'), engine = as('engine', 'governance')

for (const host of m.evidenceHosts as string[]) await step(`provider:${host}`, () => run(oracle.set_provider({ host: utf8(host), allowed: true })))
await step('tokens', () => run(native.create_outcome_vault({ market_id: id, rules_hash: keccak_256(utf8(m.rules)), scheduled_t: BigInt(tau), issuance_cap: BigInt(m.issuanceCapAtoms) })))
const sets = await read(native.vault({ market_id: id }))
const index = indexRules({ axis: AXIS_TESTNET, yes: sets.yes, collateral: USDC_CONTRACT, marketId: e.id as string, depthNLots: String(m.engine.depthNLots), maxSpreadWad: m.engine.maxSpreadWad })
const sourceId = sha256(utf8(`eros-stellar-index:${slug}`))
Object.assign(e, { yes: sets.yes, no: sets.no, indexRules: index.text, indexRulesHash: hex(index.hash), indexSourceId: hex(sourceId) })
save(d)

const zero = new Uint8Array(32), ai = m.ai, f = feedOf(m, Number(e.ledger))
const prompt = readFileSync(join(ROOT, '../oracle/src/panel/prompts/templates', `${ai.category}.txt`))
const maps = (ai.models as string[]).map((x) => `{"breakpoints":[[0,0.49],[1,0.49]],"model":${JSON.stringify(x)}}`)
const claim = readFileSync(join(ROOT, '../oracle/claim-template.txt'), 'utf8')
// Without a feed the market can only be reviewed or voided; void comes one hour of capture grace after the end.
const voidSecs = tau - Number(e.listedAt) + 3600 + (f ? 24 * 3600 : 600)
await step('listed', () => run(oracle.create_market({
  listing: {
    market_id: id, question: utf8(question), rules: utf8(m.rules), claim_template: utf8(claim), window_start: BigInt(e.listedAt as number), window_end: BigInt(tau), tau: BigInt(tau),
    group_id: zero, group_exclusive: false,
    feed: f ? { tag: 'Source', values: [{ url_template: utf8(f.urlTemplate), url_param: utf8(f.urlParam), auth_ref: zero, final_path: utf8(f.finalPath),
      final_value: utf8(f.finalValue), value_path: utf8(f.valuePath), value_type: f.valueType, decimals: f.decimals, op: f.op, target: utf8(f.target),
      buffer_secs: f.bufferSecs, l1_timeout_secs: f.l1TimeoutSecs }] } : { tag: 'None', values: undefined as never },
    allow_list: (m.evidenceHosts as string[]).map(utf8),
    ai: { model_id_hashes: (ai.models as string[]).map((x) => keccak_256(utf8(x))), prompt_hash: keccak_256(prompt), calibrator_hash: keccak_256(utf8(`[${maps.join(',')}]`)),
      category_id: keccak_256(utf8(ai.category)), high_conf_bps: ai.highConfBps },
    venue: { bond_currency: USDC_CONTRACT, min_bond: BigInt(m.venue.minBond), bond_bps: m.venue.bondBps, liveness_l1: BigInt(m.venue.livenessL1),
      liveness_auto: BigInt(m.venue.livenessAuto), liveness_reviewed: BigInt(m.venue.livenessReviewed) },
    l2_deadline_secs: m.l2DeadlineSecs, void_secs: voidSecs, monitor: k.monitor.publicKey(), oi_cap_lots: BigInt(m.oiCapLots),
    dry_run_hash: keccak_256(utf8(`rehearsal:${slug}`)), ambiguity_log_hash: keccak_256(utf8(m.rules)),
  },
  // Zero fields are filled in by the oracle.
  engine: { market_id: zero, token: USDC_CONTRACT, registry: at('oracle'), resolution_authority: at('oracle'), monitor: k.monitor.publicKey(), governance,
    source_hash: zero, rules_hash: zero, index_source_id: sourceId, index_signer: new Uint8Array(k.index.rawPublicKey()), index_rules_hash: index.hash,
    scheduled_t: 0n, listed_at: 0n, capture_grace_secs: 0n, void_secs: 0n, min_order_lots: BigInt(m.engine.minOrderLots), max_order_lots: BigInt(m.engine.maxOrderLots),
    max_liq_lots_per_ledger: BigInt(m.engine.maxLiqLots), fallback_price_wad: 0n, deployment_cap_x: BigInt(m.engine.deploymentCapX), depth_n_lots: BigInt(m.engine.depthNLots),
    max_spread_wad: BigInt(m.engine.maxSpreadWad), bootstrap_band_wad: BigInt(m.engine.bootstrapBandWad), max_traders: m.engine.maxTraders, fallback_listed: false,
    template: 0, funding_enabled: false },
} as never)))
await step('bound', () => run(native.bind_market({ market_id: id })))
await step('risk-profile', () => run(engine.stage_risk_params({ market_id: id, params: new Uint8Array(readFileSync(join(ROOT, 'clients/ops/fixtures/calibrated_5x.params.bin'))) })))

// Reserve, then open the market.
const lp = k.lp.publicKey(), want = BigInt(m.reserveUsdc) * ATOMS
if (!tx.reserve && await usdcAtoms(lp) < want) await step('reserve-usdc', () => buyUsdc(k.lp, String(m.reserveUsdc), '9500'))
await step('reserve-deposit', () => run(as('vault', 'lp').deposit({ owner: lp, atoms: want })))
await step('reserve', () => run(as('account', 'lp').allocate_reserve({ owner: lp, market_id: id, atoms: want })))
await step('activated', () => run(engine.activate_market({ market_id: id })))

// Open both AXIS pairs. Listing burns a little XRF, which the test exchange sells for XLM.
const cfg = await read(native.config()), bound = await read(native.vault({ market_id: id }))
if (!d.steps['xrf:governance']) {
  const t = await submit(k.governance, [Operation.changeTrust({ asset: XRF }), Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '1',
    destination: governance, destAsset: XRF, destAmount: '10', path: [] })])
  d.steps['xrf:governance'] = { tx: [t.hash], at: new Date().toISOString() }
  save(d)
}
for (const side of ['yes', 'no'] as const) await step(`axis-${side}`, async () => {
  const pair = axisPair(AXIS_TESTNET, cfg as never, bound as never, side)
  const call = axisSubsidize(pair, governance, 9000n)
  const source = await retry(() => server.getAccount(governance))
  const ready = await server.prepareTransaction(axisTransaction(source, PASSPHRASE, call, BigInt(Math.floor(Date.now() / 1000)), '1000000'))
  ready.sign(k.governance)
  const sent = await server.sendTransaction(ready)
  const done = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 })
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`AXIS listing ${sent.hash} ${done.status}`)
  return { hash: sent.hash }
})
const state = await read(as('lens', 'governance').market_state({ market_id: id }))
save(d)
console.log(slug, e.id, 'ends', new Date(tau * 1000).toISOString(), 'active', state.active, 'phase', state.phase)

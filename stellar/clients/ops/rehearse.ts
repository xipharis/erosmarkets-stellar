// Manual steps of a rehearsal on a DUMMY market. They play traders, the review committee, a disputer and the dispute
// resolvers with test keys. Refuses any market that is not marked dummy.
//   npx tsx ops/rehearse.ts <slug> trade [lots] | long <lots> <usdc> | price <tick|off> | judge [after] | early | review <1|2|3> | report <1|2> | dispute | vote <yes|no> | claim | status
import { Address, Contract, nativeToScVal, xdr } from '@stellar/stellar-sdk'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { AXIS_TESTNET_API, axisQuote, axisTrade } from '../src/axis.ts'
import { read } from '../src/contracts.ts'
import { State } from '../src/gen/eros_oracle/types.ts'
import { ATOMS } from '../src/network.ts'
import { oracleDigest, signAll } from '../src/signing.ts'
import { axisSend, tokenRead } from './axis.ts'
import { buyUsdc, run, server, submit, usdcAtoms } from './chain.ts'
import { addr, as, at, k, ledger, markets, type Market } from './context.ts'
import { record, save } from './env.ts'
import { judge, summary } from './jobs/panel.ts'
import { buildReport, deliverReport } from './jobs/resolver.ts'
import { log } from './log.ts'

const [slug, action, arg, arg2] = process.argv.slice(2)
const m = (await markets()).find((x) => x.slug === slug)
if (!m || !m.dummy) throw new Error('Name a listed dummy market')
const id = { market_id: m.id }, utf8 = (s: string) => new TextEncoder().encode(s)
const say = (event: string, data: Record<string, unknown> = {}) => log('rehearsal', `${m.slug} ${event}`, data)
const URI = utf8('DUMMY rehearsal evidence: no real event'), oracle = as('oracle', 'attestor')
const lots = Number(arg ?? 20_000)

async function trader(who: 'alice' | 'bob', long: boolean) {
  const me = addr(who)
  if (await usdcAtoms(me).catch(() => 0n) < 60n * ATOMS) say(`${who} bought test USDC`, { tx: (await buyUsdc(k[who], '100', '9000')).hash })
  if (!(await read(as('lens', who).trader_id({ ...id, owner: me })).catch(() => 0))) {
    say(`${who} deposited`, { tx: (await run(() => as('vault', who).deposit({ owner: me, atoms: 20n * ATOMS }))).hash })
    say(`${who} margin`, { tx: (await run(() => as('account', who).allocate({ owner: me, ...id, atoms: 20n * ATOMS }))).hash })
  }
  const max_fills = (await read(as('lens', who).market_state(id))).max_fills
  const o = await run(() => as('trade', who).place_order({ owner: me, ...id, order: { kind: 1, is_buy: long, reduce_only: false, tick: long ? 530 : 470, size: BigInt(lots), max_fills, expiry_ledger: 0 } }))
  say(`${who} ${long ? 'long' : 'short'} ${lots} lots`, { tx: o.hash })
  // Then 5 YES (or NO) tokens on AXIS, routed through its public quote.
  const pair = long ? m!.yes : m!.no, l = await ledger()
  const t = { trader: me, buy: true, kind: 'ioc' as const, lots: 5_000n, tick: 530, now: l.time, approveUntil: l.sequence + 1000 }
  const orders = await axisQuote(AXIS_TESTNET_API, pair, t)
  const a = await axisSend(k[who], axisTrade(pair, { ...t, orders }))
  say(`${who} bought ${long ? 'YES' : 'NO'} on AXIS`, { tx: a.hash, tokens: await tokenRead(me, pair.outcome, 'balance', me) })
}

const actions: Record<string, () => Promise<unknown>> = {
  async trade() { await Promise.all([trader('alice', true), trader('bob', false)]) },

  /** Alice opens a leveraged long with a chosen amount of margin, to rehearse a liquidation. */
  async long() {
    const margin = BigInt(Math.round(Number(arg2) * 1e6)), me = addr('alice')
    if (!(margin > 0n) || !(lots > 0)) throw new Error('long <lots> <usdc>')
    if (await usdcAtoms(me).catch(() => 0n) < margin) say('alice bought test USDC', { tx: (await buyUsdc(k.alice, '100', '9000')).hash })
    say('alice deposited', { tx: (await run(() => as('vault', 'alice').deposit({ owner: me, atoms: margin }))).hash })
    say('alice margin', { atoms: margin, tx: (await run(() => as('account', 'alice').allocate({ owner: me, ...id, atoms: margin }))).hash })
    const lens = as('lens', 'alice'), mid = Number((await read(lens.market_risk(id))).index_wad / 10n ** 15n), max_fills = (await read(lens.market_state(id))).max_fills
    const o = await run(() => as('trade', 'alice').place_order({ owner: me, ...id, order: { kind: 1, is_buy: true, reduce_only: false, tick: mid + 15, size: BigInt(lots), max_fills, expiry_ledger: 0 } }))
    say(`alice long ${lots} lots`, { tx: o.hash, result: o.value })
    await actions.accounts!()
  },

  /** Every trader's position and distance from liquidation. */
  async accounts() {
    const lens = as('lens', 'keeper'), risk = await read(lens.market_risk(id)), n = Number((await read(lens.market_state(id))).participant_count)
    say('market', { ...risk })
    for (let trader = 1; trader <= n; trader++) say(`trader ${trader}`, { ...await read(lens.account_risk({ ...id, trader })) })
  },

  /** Move the dummy market's price: the maker quotes around this tick until `price off`. */
  async price() {
    const tick = arg === 'off' ? 0 : Number(arg)
    if (!Number.isInteger(tick) || tick < 0 || tick > 950 || (tick && tick < 50)) throw new Error('price <50-950|off>')
    const d = record(), e = d.markets[m.slug]!
    if (tick) e.rehearsalMid = tick; else delete e.rehearsalMid
    save(d)
    say(tick ? `price moved to ${tick} by hand` : 'price follows the maker inventory again')
  },

  /** Ask the AI panel about the market as it stands and print its answer. Nothing is signed or sent. */
  async judge() { say('panel dry run', summary(await judge(m, arg === 'after' ? 2 : 1))) },

  /** Monitor stops new risk and asks for an early check, which the panel answers. */
  async early() {
    const reason = new Uint8Array(32); reason.set(utf8('dummy-early-check'))
    say('reduce-only', { tx: (await run(() => as('engine', 'monitor').request_reduce_only({ caller: addr('monitor'), ...id, reason }))).hash })
    say('early check', { tx: (await run(() => as('oracle', 'monitor').request_early_check(id))).hash })
    say('the operator now asks the AI panel')
  },

  async review() {
    const outcome = Number(arg)
    if (![1, 2, 3].includes(outcome)) throw new Error('Outcome 1, 2 or 3')
    const r = await read(oracle.resolution(id)), early = r.state === State.EarlyReview
    const p = { attempt: r.attempts, deadline: (await ledger()).time + 600n, early, early_round: r.early_round, evidence_hash: keccak_256(URI), evidence_uri_hash: keccak_256(URI),
      market_id: m.id, note_hash: keccak_256(utf8('dummy review')), outcome, rejected_mask: r.rejected_mask, trust_set_id: early ? (await read(oracle.config())).active_trust_set_id : r.trust_set_id }
    const value = oracle.spec.funcArgsToScVals('submit_reviewed_proposal', { p, uri: URI, signatures: [] })[0]!
    const signatures = signAll(oracleDigest(at('oracle'), 'reviewed', value), [k.member1, k.member2])
    say(`committee proposed ${outcome}`, { tx: (await run(() => oracle.submit_reviewed_proposal({ p, uri: URI, signatures }))).hash })
  },

  /** A layer 1 report with an outcome chosen by hand, to rehearse a wrong report being caught. */
  async report() {
    const outcome = Number(arg)
    if (outcome !== 1 && outcome !== 2) throw new Error('Outcome 1 or 2')
    say(`layer 1 reported ${outcome} by hand`, { tx: await deliverReport(await buildReport(m, outcome, 'dummy', (await ledger()).time)) })
  },

  async dispute() {
    const r = await read(oracle.resolution(id))
    const aid = r.assertion_id
    if (!aid) throw new Error('Nothing to dispute')
    if (await usdcAtoms(addr('bob')) < r.bond) say('bob bought test USDC for the bond', { tx: (await buyUsdc(k.bob, '100', '9000')).hash })
    say('disputed by bob', { bond: r.bond, tx: (await run(() => as('venue', 'bob').dispute({ assertion_id: aid, disputer: addr('bob') }))).hash })
  },

  /** Two of three resolvers vote directly on the Tholos contract. */
  async vote() {
    if (arg !== 'yes' && arg !== 'no') throw new Error('vote yes (claim is true) or no')
    const r = await read(oracle.resolution(id)), c = await read(as('venue', 'attestor').tholos_case({ assertion_id: r.assertion_id! }))
    if (!c) throw new Error('No Tholos case')
    for (const who of ['resolver1', 'resolver2'] as const) {
      const t = await submit(k[who], [new Contract(c[0]).call('resolve', Address.fromString(addr(who)).toScVal(), nativeToScVal(c[1], { type: 'u64' }), xdr.ScVal.scvBool(arg === 'yes'))], true)
      say(`${who} voted ${arg}`, { tx: t.hash })
    }
  },

  async claim() {
    for (const who of ['alice', 'bob', 'maker'] as const) {
      const owner = addr(who), due = await read(as('lens', who).claimable({ ...id, owner })), before = await usdcAtoms(owner)
      if (due) say(`${who} claimed the perp payout`, { atoms: due, tx: (await run(() => as('account', who).claim({ ...id, owner }))).hash })
      const [yes, no] = await Promise.all([m.yes, m.no].map((p) => tokenRead(owner, p.outcome, 'balance', owner))) as [bigint, bigint]
      if (yes || no) { const t = await run(() => as('native', who).redeem({ ...id, owner, receiver: owner, yes_atoms: yes, no_atoms: no })); say(`${who} redeemed tokens`, { yes, no, paid: t.value, tx: t.hash }) }
      say(`${who} USDC change`, { atoms: await usdcAtoms(owner) - before })
    }
  },

  async status() {
    const r = await read(oracle.resolution(id)), s = await read(as('lens', 'attestor').settlement(id))
    say('status', { state: State[r.state], proposed: r.proposed, outcome: r.outcome, attempts: r.attempts, rejected: r.rejected_mask, bond: r.bond, claims: s.claims_enabled, payouts: s.total_trader_payout_atoms, ledger: (await server.getLatestLedger()).sequence })
  },
}
const f = actions[action ?? '']
if (!f) throw new Error(`Actions: ${Object.keys(actions).join(', ')}`)
await f()

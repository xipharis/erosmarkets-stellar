// Liquidity for the test network: a small two-sided ladder on both AXIS books and on the perp.
// There is no outside price. The mid moves only when people buy from or sell to this maker.
import { AXIS_TESTNET, axisTrade, type AxisPair } from '../../src/axis.ts'
import { read } from '../../src/contracts.ts'
import { ATOMS, USDC_CONTRACT } from '../../src/network.ts'
import { approve, axisOrders, axisReprice, axisSend, tokenRead } from '../axis.ts'
import { buyUsdc, server, usdcAtoms } from '../chain.ts'
import { addr, as, k, ledger, type Market, send } from '../context.ts'
import { fairFrom, levelClaims, perpMidFrom, stockPlan } from '../quote-rules.ts'

const CLAIMS = 50n, PERP_USDC = 60n, OFFSETS = [10, 20]
const levelLots = (m: Market) => levelClaims(m.dummy) * 1000n
// A move of more than 100 ticks in five minutes stops new risk until a person lifts it. Our own quotes must not cause that.
const MAX_STEP = 6
// The contract lets one batch examine six resting orders in total: three per side.
const PERP_LOTS = 50_000n, PERP_HALF = 10, FOLLOW = 2
const me = () => addr('maker')
const spotMid = new Map<string, number>()
const quoted = new Map<string, { epoch: bigint; mid: number; lots: bigint }>()

async function traderId(m: Market) {
  return read(as('lens', 'maker').trader_id({ market_id: m.id, owner: me() })).catch(() => 0)
}

/** Fund the maker for a market once: perp margin, complete YES/NO sets, and the AXIS allowances. */
export async function prepare(m: Market) {
  const until = (await server.getLatestLedger()).sequence + 500_000, did: string[] = []
  const held = await tokenRead(me(), m.yes.outcome, 'balance', me())
  const seated = await traderId(m), need = (seated ? 0n : PERP_USDC) + (held ? 0n : CLAIMS)
  if (need && await usdcAtoms(me()).catch(() => 0n) < (need + 50n) * ATOMS) did.push((await buyUsdc(k.maker, String(4n * need + 50n), '9000')).hash)
  if (!held && !(await tokenRead(me(), m.no.outcome, 'balance', me()))) did.push((await send('maker', () => as('native', 'maker').split({ market_id: m.id, owner: me(), receiver: me(), atoms: CLAIMS * ATOMS }))).hash)
  if (!seated) {
    did.push((await send('maker', () => as('vault', 'maker').deposit({ owner: me(), atoms: PERP_USDC * ATOMS }))).hash)
    did.push((await send('maker', () => as('account', 'maker').allocate({ owner: me(), market_id: m.id, atoms: PERP_USDC * ATOMS }))).hash)
  }
  for (const token of [m.yes.outcome, m.no.outcome, USDC_CONTRACT]) {
    if (await tokenRead(me(), token, 'allowance', me(), AXIS_TESTNET) < 10n ** 11n) did.push((await approve(k.maker, token, AXIS_TESTNET, 10n ** 13n, until)).hash)
  }
  return did
}

/** Mid price from inventory: every five claims of YES sold (net), as tokens or as a perp long, move it up one tick. */
export async function fairTick(m: Market) {
  if (m.rehearsalMid) return m.rehearsalMid
  const [yes, no, trader] = await Promise.all([tokenRead(me(), m.yes.outcome, 'balance', me()), tokenRead(me(), m.no.outcome, 'balance', me()), traderId(m)])
  const position = trader ? (await read(as('lens', 'maker').account_risk({ market_id: m.id, trader }))).position_lots : 0n
  return fairFrom(yes, no, position)
}

async function indexTick(m: Market) {
  const risk = await read(as('lens', 'maker').market_risk({ market_id: m.id }))
  return risk.index_available ? Number((risk.index_wad + 5n * 10n ** 14n) / 10n ** 15n) : null
}

async function quoteAxis(pair: AxisPair, mid: number, now: bigint, level: bigint) {
  const mine = await axisOrders(pair, me()), txs: string[] = []
  const want = [true, false].flatMap((buy) => OFFSETS.map((d) => ({ buy, tick: buy ? mid - d : mid + d })))
  const live = (buy: boolean) => mine.filter((o) => (o.selling === pair.collateral) === buy)
  const moves: { id: bigint; buy: boolean; tick: number; lots: bigint }[] = []
  for (const buy of [true, false]) {
    const have = live(buy), targets = want.filter((w) => w.buy === buy)
    for (const [i, w] of targets.entries()) {
      const o = have[i], cost = BigInt(w.tick) * pair.scale
      if (!o) {
        const nonce = BigInt(Date.now()) * 1000n + BigInt(txs.length)
        txs.push((await axisSend(k.maker, axisTrade(pair, { trader: me(), buy, kind: 'limit', lots: level, tick: w.tick, now, nonce }))).hash)
        continue
      }
      const full = buy ? level * cost : level * 1000n, price = buy ? (10n ** 21n + cost - 1n) / cost : cost * 10n ** 15n
      if (o.price !== price || o.amount * 2n < full) moves.push({ id: o.id, buy, tick: w.tick, lots: level })
    }
  }
  if (moves.length) txs.push((await axisSend(k.maker, axisReprice(pair, me(), moves))).hash)
  return txs
}

/** Orders from an earlier hour stay in the queue until a taker steps over them, and a taker looks at only a few orders.
 * Send an order that looks at exactly those: it removes them and trades nothing. */
async function clearDead(m: Market) {
  const lens = as('lens', 'maker'), id = { market_id: m.id }, txs: string[] = []
  for (const bids of [true, false]) {
    const d = await read(lens.dead_orders_ahead({ ...id, bids }))
    if (!d.count) continue
    const order = { kind: 1, is_buy: !bids, reduce_only: false, tick: d.tick, size: 1n, max_fills: Math.min(d.count, 3), expiry_ledger: 0 }
    txs.push((await send('maker', () => as('trade', 'maker').place_order({ owner: me(), ...id, order }))).hash)
  }
  return txs
}

/** Keep one bid and one ask around the maker's price. Old quotes are replaced in one transaction, so the book is never empty. */
export async function quotePerp(m: Market) {
  const lens = as('lens', 'maker'), id = { market_id: m.id }
  const [index, risk, state, trader] = await Promise.all([indexTick(m), read(lens.market_risk(id)), read(lens.market_state(id)), traderId(m)])
  if (index === null || !trader || state.work !== 0) return null
  const mid = perpMidFrom(spotMid.get(m.hex), index)
  const last = quoted.get(m.hex)
  const own = (await read(lens.open_orders({ ...id, trader }))).filter((o) => o.current)
  const lots = (buy: boolean) => own.reduce((n, o) => n + (o.is_buy === buy ? o.lots : 0n), 0n), target = last?.lots ?? PERP_LOTS
  const cleared = risk.pricing_mode ? await clearDead(m) : [] // before trading opens the engine takes no such order
  const moved = !last || last.epoch !== state.epoch || Math.abs(last.mid - mid) >= FOLLOW || lots(true) * 2n < target || lots(false) * 2n < target
  if (!moved) return cleared.length ? { mid, cleared } : null
  // A position uses up margin. When the full size no longer fits, offer less instead of nothing.
  for (let size = PERP_LOTS; ; size /= 2n) {
    const place = (is_buy: boolean, tick: number) => ({ kind: 0, is_buy, reduce_only: false, tick, size, max_fills: 3, expiry_ledger: 0 })
    try {
      const t = await send('maker', () => as('trade', 'maker').batch({ owner: me(), ...id, cancels: own.map((o) => o.id), places: [place(true, mid - PERP_HALF), place(false, mid + PERP_HALF)] }))
      quoted.set(m.hex, { epoch: state.epoch, mid, lots: size })
      return { mid, lots: size, cleared, tx: t.hash }
    } catch (e) { if (size <= PERP_LOTS / 8n) throw e }
  }
}

/** The two selling levels must be covered in full, or AXIS refuses every new price. Buy USDC and mint sets when short. */
async function restock(m: Market) {
  const txs: string[] = []
  const [yes, no, usdc] = await Promise.all([tokenRead(me(), m.yes.outcome, 'balance', me()), tokenRead(me(), m.no.outcome, 'balance', me()), usdcAtoms(me())])
  const { mint, buy } = stockPlan(levelClaims(m.dummy), yes, no, usdc)
  if (buy) txs.push((await buyUsdc(k.maker, String(buy), '9000')).hash)
  // Equal amounts of both tokens, so the price set by inventory does not move.
  if (mint) txs.push((await send('maker', () => as('native', 'maker').split({ market_id: m.id, owner: me(), receiver: me(), atoms: mint * ATOMS }))).hash)
  return txs
}

/** Quote both AXIS books. */
export async function quoteSpot(m: Market) {
  const now = (await ledger()).time
  if (now + 60n >= m.tau) return null
  const restocked = await restock(m), fair = await fairTick(m)
  // After a restart, continue from the current index instead of jumping to our own view.
  const last = spotMid.get(m.hex) ?? (await indexTick(m)) ?? fair
  const mid = last + Math.max(-MAX_STEP, Math.min(MAX_STEP, fair - last))
  const yes = await quoteAxis(m.yes, mid, now, levelLots(m)), no = await quoteAxis(m.no, 1000 - mid, now, levelLots(m))
  spotMid.set(m.hex, mid)
  return restocked.length || yes.length || no.length ? { mid, restocked, yes, no } : null
}

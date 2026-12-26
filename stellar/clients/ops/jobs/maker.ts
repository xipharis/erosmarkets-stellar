// Liquidity for the test network: a small two-sided ladder on both AXIS books and on the perp.
// There is no outside price. The mid moves only when people buy from or sell to this maker.
import { AXIS_TESTNET, axisOrder, axisOrderId, axisTrade, type AxisPair } from '../../src/axis.ts'
import { read } from '../../src/contracts.ts'
import { ATOMS, UNITS_PER_ATOM, USDC_CONTRACT } from '../../src/network.ts'
import { approve, axisOrders, axisRead, axisReprice, axisSend, type Reprice, tokenRead } from '../axis.ts'
import { buyUsdc, usdcAtoms } from '../chain.ts'
import { addr, as, k, ledger, type Market, send, view } from '../context.ts'
import { fairFrom, ladder, ladderClaims, levelSize, nextMid, perpMidFrom, perpSizes, type Quoted, stockPlan } from '../quote-rules.ts'

const CLAIMS = 50n, PERP_USDC = 60n
// The contract lets one batch examine six resting orders in total: three per side.
const PERP_LOTS = 50_000n, PERP_HALF = 10, FOLLOW = 2
const me = () => addr('maker')
const spotMid = new Map<string, number>(), spotPast = new Map<string, Quoted[]>()
const quoted = new Map<string, { epoch: bigint; mid: number; full: bigint }>()

const seats = new Map<string, number>()
async function traderId(m: Market) {
  const seat = seats.get(m.hex) ?? await read(view('lens').trader_id({ market_id: m.id, owner: me() })).catch(() => 0)
  if (seat) seats.set(m.hex, seat) // a trader keeps the number for good
  return seat
}

/** Fund the maker for a market once: perp margin, complete YES/NO sets, and the AXIS allowances. */
export async function prepare(m: Market) {
  const until = (await ledger()).sequence + 500_000, did: string[] = []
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

/** Everything the maker holds in a market, read together: its tokens, USDC and perp position. */
async function holdings(m: Market) {
  const position = async () => { const trader = await traderId(m); return trader ? (await read(view('lens').account_risk({ market_id: m.id, trader }))).position_lots : 0n }
  const [yes, no, lots] = await Promise.all([tokenRead(me(), m.yes.outcome, 'balance', me()), tokenRead(me(), m.no.outcome, 'balance', me()), position()])
  // Every five claims of YES sold (net), as tokens or as a perp long, move the maker's price up one tick.
  return { yes, no, fair: m.rehearsalMid ?? fairFrom(yes, no, lots) }
}

const tickOf = (risk: { index_available: boolean; index_wad: bigint }) => risk.index_available ? Number((risk.index_wad + 5n * 10n ** 14n) / 10n ** 15n) : null
const indexTick = async (m: Market) => tickOf(await read(view('lens').market_risk({ market_id: m.id })))

interface NewOrder { pair: AxisPair; buy: boolean; tick: number; lots: bigint; urgent: boolean }
type Resting = Omit<Awaited<ReturnType<typeof axisOrders>>[number], 'backed'>
/** Orders placed in the last minute. The public API may not list them yet, and placing them again would double the offer. */
const placed = new Map<string, { at: number; id: bigint }[]>()
/** The maker's orders in one pair: those the API lists, and new ones it does not know yet, read from the chain. */
async function resting(pair: AxisPair): Promise<Resting[]> {
  const listed = await axisOrders(pair, me()), known = new Set(listed.map((o) => o.id))
  const unlisted = (placed.get(pair.outcome) ?? []).filter((p) => Date.now() - p.at < 60_000 && !known.has(p.id))
  const found = await Promise.all(unlisted.map((p) => axisRead(me(), axisOrder(pair.axis, p.id)) as Promise<Resting | null>))
  return [...listed, ...found.filter((o) => o !== null)]
}

/** What one book needs: standing orders to move, and orders to add for levels that were bought out. */
async function planAxis(pair: AxisPair, mid: number, behind: number, dummy: boolean) {
  const mine = await resting(pair)
  const moves: Reprice[] = [], adds: NewOrder[] = []
  for (const buy of [true, false]) {
    const have = mine.filter((o) => (o.selling === pair.collateral) === buy)
    for (const [i, l] of ladder(dummy).entries()) {
      const tick = buy ? mid - l.offset : mid + l.offset, lots = levelSize(l, buy, behind) * 1000n
      const o = have[i], cost = BigInt(tick) * pair.scale
      // Without any order on one side the market has no valid price. A missing outer level can wait.
      if (!o) { adds.push({ pair, buy, tick, lots, urgent: i === 0 }); continue }
      const full = buy ? lots * cost : lots * 1000n, price = buy ? (10n ** 21n + cost - 1n) / cost : cost * 10n ** 15n
      if (o.price !== price || o.amount * 2n < full || o.amount > full * 2n) moves.push({ pair, id: o.id, buy, tick, lots })
    }
  }
  return { moves, adds }
}

let nonces = 0n
async function addOrder({ pair, buy, tick, lots }: NewOrder) {
  const nonce = BigInt(Date.now()) * 1000n + nonces++ % 1000n, now = (await ledger()).time
  const { hash } = await axisSend(k.maker, axisTrade(pair, { trader: me(), buy, kind: 'limit', lots, tick, now, nonce }))
  placed.set(pair.outcome, [...(placed.get(pair.outcome) ?? []).filter((p) => Date.now() - p.at < 60_000), { at: Date.now(), id: axisOrderId(me(), nonce) }])
  return hash
}

const waiting = new Map<string, NewOrder[]>()
/** Put back the outer levels that quoteSpot left for later. */
export async function fillLevels(m: Market) {
  const adds = waiting.get(m.hex) ?? [], txs: string[] = []
  waiting.delete(m.hex)
  for (const o of adds) txs.push(await addOrder(o))
  return txs.length ? txs : null
}

/** Orders from an earlier hour stay in the queue until a taker steps over them, and a taker looks at only a few orders.
 * Send an order that looks at exactly those: it removes them and trades nothing. */
async function clearDead(m: Market) {
  const lens = view('lens'), id = { market_id: m.id }, txs: string[] = []
  const dead = await Promise.all([true, false].map(async (bids) => ({ bids, ...await read(lens.dead_orders_ahead({ ...id, bids })) })))
  for (const { bids, ...d } of dead) {
    if (!d.count) continue
    const order = { kind: 1, is_buy: !bids, reduce_only: false, tick: d.tick, size: 1n, max_fills: Math.min(d.count, 3), expiry_ledger: 0 }
    txs.push((await send('maker', () => as('trade', 'maker').place_order({ owner: me(), ...id, order }))).hash)
  }
  return txs
}

/** Keep one bid and one ask around the maker's price. Old quotes are replaced in one transaction, so the book is never empty. */
export async function quotePerp(m: Market) {
  const lens = view('lens'), id = { market_id: m.id }, trader = await traderId(m)
  if (!trader) return null
  const [risk, state, { fair }, orders] = await Promise.all([read(lens.market_risk(id)), read(lens.market_state(id)), holdings(m), read(lens.open_orders({ ...id, trader }))])
  const index = tickOf(risk)
  if (index === null || state.work !== 0) return null
  const mid = perpMidFrom(spotMid.get(m.hex), index), behind = fair - mid
  const last = quoted.get(m.hex)
  const own = orders.filter((o) => o.current)
  const lots = (buy: boolean) => own.reduce((n, o) => n + (o.is_buy === buy ? o.lots : 0n), 0n), target = perpSizes(last?.full ?? PERP_LOTS, behind)
  // Used up, or larger than it should be now.
  const off = (have: bigint, want: bigint) => have * 2n < want || have > want * 2n
  const cleared = risk.pricing_mode ? await clearDead(m) : [] // before trading opens the engine takes no such order
  const moved = !last || last.epoch !== state.epoch || Math.abs(last.mid - mid) >= FOLLOW || off(lots(true), target.bid) || off(lots(false), target.ask)
  if (!moved) return cleared.length ? { mid, cleared } : null
  // A position uses up margin. When the full size no longer fits, offer less instead of nothing.
  for (let full = PERP_LOTS; ; full /= 2n) {
    const { bid, ask } = perpSizes(full, behind)
    const place = (is_buy: boolean, tick: number, size: bigint) => ({ kind: 0, is_buy, reduce_only: false, tick, size, max_fills: 3, expiry_ledger: 0 })
    try {
      const t = await send('maker', () => as('trade', 'maker').batch({ owner: me(), ...id, cancels: own.map((o) => o.id), places: [place(true, mid - PERP_HALF, bid), place(false, mid + PERP_HALF, ask)] }))
      quoted.set(m.hex, { epoch: state.epoch, mid, full })
      return { mid, bid, ask, cleared, tx: t.hash }
    } catch (e) { if (full <= PERP_LOTS / 8n) throw e }
  }
}

/** Every selling level must be covered in full, or AXIS refuses every new price. Buy USDC and mint sets when short. */
async function restock(m: Market, yes: bigint, no: bigint, usdc: bigint) {
  const txs: string[] = []
  const { mint, buy } = stockPlan(ladderClaims(m.dummy), yes, no, usdc)
  if (buy) txs.push((await buyUsdc(k.maker, String(buy), '9000')).hash)
  // Equal amounts of both tokens, so the price set by inventory does not move.
  if (mint) txs.push((await send('maker', () => as('native', 'maker').split({ market_id: m.id, owner: me(), receiver: me(), atoms: mint * ATOMS }))).hash)
  return txs
}

/** Quote both AXIS books. */
export async function quoteSpot(m: Market) {
  waiting.delete(m.hex)
  const [{ time: now }, { yes: yesHeld, no: noHeld, fair }, usdc] = await Promise.all([ledger(), holdings(m), tokenRead(me(), USDC_CONTRACT, 'balance', me())])
  if (now + 60n >= m.tau) return null
  const restocked = await restock(m, yesHeld, noHeld, usdc / UNITS_PER_ATOM)
  // After a restart, continue from the current index instead of jumping to our own view.
  const start = spotPast.get(m.hex) ?? [{ at: Number(now), mid: (await indexTick(m)) ?? fair }]
  const { mid, past } = nextMid(fair, start, Number(now)), behind = fair - mid
  // Remember the attempt first: if only one book gets its new price, the move still counts.
  spotPast.set(m.hex, past)
  const [yes, no] = await Promise.all([planAxis(m.yes, mid, behind, m.dummy), planAxis(m.no, 1000 - mid, -behind, m.dummy)])
  // Both books move in one transaction, so YES and NO never disagree and the price waits for one ledger, not several.
  const moves = [...yes.moves, ...no.moves], adds = [...yes.adds, ...no.adds], txs: string[] = []
  if (moves.length) txs.push((await axisSend(k.maker, axisReprice(me(), moves))).hash)
  for (const o of adds.filter((o) => o.urgent)) txs.push(await addOrder(o))
  waiting.set(m.hex, adds.filter((o) => !o.urgent))
  spotMid.set(m.hex, mid)
  return restocked.length || txs.length ? { mid, restocked, txs } : null
}

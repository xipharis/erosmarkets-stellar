// One market's working cycle, in a fixed order: roll the hourly epoch, quote, sample the perp book, publish INDEX, sample
// again, liquidate. The order matters. The contract accepts a book sample only when the book then stays unchanged until a
// newer INDEX price arrives, and an INDEX price older than the sample voids it. Jobs that ran side by side broke each
// other's samples in a fast market, which left the market without a mark price and stopped liquidations.
import { read, valueOf } from '../../src/contracts.ts'
import { sleep } from '../chain.ts'
import { addr, as, ledger, type Market, send } from '../context.ts'
import { message } from '../log.ts'
import { prepare, quotePerp, quoteSpot } from './maker.ts'
import { publish } from './publisher.ts'

const next = new Map<string, number>(), ready = new Set<string>()

export async function cycle(m: Market) {
  const lens = as('lens', 'keeper'), engine = as('engine', 'keeper'), id = { market_id: m.id }
  let s = await read(lens.market_state(id))
  const now = (await ledger()).time
  if (!s.active || s.phase !== 0 || now >= m.tau) return null
  const done: Record<string, unknown> = {}
  // Trouble in one step, such as AXIS being away, must not stop the others.
  const attempt = async (name: string, f: () => Promise<unknown>) => { try { const r = await f(); if (r) done[name] = r } catch (e) { done[name] = { error: message(e) } } }

  if (!ready.has(m.hex)) await attempt('prepared', async () => { const did = await prepare(m); ready.add(m.hex); return did.length ? did : null })
  await attempt('rollover', async () => {
    const txs: string[] = []
    while ((s.work === 0 && now >= s.epoch_end && !txs.length) || s.work === 1) {
      txs.push((await send('keeper', () => engine.roll_pages({ ...id, expected_epoch: s.epoch, expected_work: s.work, expected_cursor: s.cursor, max_pages: 1 }))).hash)
      s = await read(lens.market_state(id))
    }
    return txs.length ? txs : null
  })
  await attempt('spot', () => quoteSpot(m))
  // From the final-day floor until its sweep the perp takes no orders, so there is no book to sample. Skipping both leaves
  // the shared accounts free for the markets that do trade.
  const book = !((await read(lens.market_risk(id))).pending_work & 1)
  if (book) await attempt('perp', () => quotePerp(m))
  const sample = async () => (await send('keeper', () => as('account', 'keeper').sample_perp(id))).hash
  if (book) await attempt('capture', sample)
  await attempt('index', async () => {
    // The price must be observed on a later ledger than the sample.
    if (book) for (const since = (await ledger()).time; (await ledger()).time <= since;) await sleep(1000)
    return publish(m)
  })
  if (book) await attempt('seal', sample)

  const risk = await read(lens.market_risk(id))
  if (risk.pricing_mode === 0) {
    const ready = await engine.activate_pricing(id).then((t) => { valueOf(t); return true }).catch(() => false)
    if (ready) await attempt('activatePricing', async () => (await send('keeper', () => engine.activate_pricing(id))).hash)
  }
  if (risk.liquidation_remaining_lots > 0n) await attempt('liquidate', () => liquidate(m, Number(s.participant_count), risk.liquidation_remaining_lots))
  return { epoch: s.epoch, mode: risk.pricing_mode, stage: risk.stage, twap: risk.index_available ? risk.index_wad : null, mark: risk.mark_available ? risk.mark_wad : null, traders: s.participant_count,
    ...(risk.monitor_restricted ? { attention: `Only reducing trades are allowed, and nobody can be liquidated by price. After reviewing the move: npx tsx ops/monitor.ts ${m.slug} clear` } : {}), ...done }
}

/** Look at up to 16 accounts per pass; act on the first one the contract would liquidate. */
async function liquidate(m: Market, count: number, max: bigint) {
  const lens = as('lens', 'keeper'), n = Math.min(count, 16), start = next.get(m.hex) ?? 0
  const ids = Array.from({ length: n }, (_, i) => (start + i) % count + 1)
  next.set(m.hex, (start + n) % Math.max(count, 1))
  const accounts = await Promise.all(ids.map((trader) => read(lens.account_risk({ market_id: m.id, trader }))))
  for (const a of accounts.filter((x) => x.position_lots !== 0n)) {
    const call = () => as('keeper', 'keeper').liquidate({ keeper: addr('keeper'), market_id: m.id, trader: a.trader, max_lots: max, max_examinations: 3, partner: 0 })
    // The contract answers a healthy account with an empty report. Send only a call that closes lots, or a takeover.
    const works = await call().then(valueOf).then((r) => r.book_lots > 0n || r.paired_lots > 0n || (r.mode === 3 && r.result === 2), () => false)
    if (!works) continue
    const r = await send('keeper', call)
    return { trader: a.trader, tx: r.hash, report: r.value }
  }
  return null
}

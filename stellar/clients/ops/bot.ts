// An automated trader for testnet, so that prices move when nobody is there. It trades YES and NO tokens on AXIS towards a
// rough estimate of each market's odds, at irregular times. It is separate from the operator: it has one ordinary wallet
// and none of the operator's keys. The app names its address and leaves its trades out of the volume.
//   npx tsx ops/bot.ts wallet        make a wallet if there is none, and name it in the deployment record
//   npx tsx ops/bot.ts fund <usdc>   get test XLM and swap some of it for test USDC
//   npx tsx ops/bot.ts check         one pass: show every decision and simulate its trade, send nothing
//   npx tsx ops/bot.ts run           trade until stopped
// The key comes from EROS_BOT_SECRET or the file that `wallet` made. EROS_BOT_PAUSED=1 keeps it running without trading.
import { Keypair } from '@stellar/stellar-sdk'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { AXIS_TESTNET, axisPair, axisTrade, axisTransaction, axisVerifiedBook, type AxisPair } from '../src/axis.ts'
import { connect, read, type ContractName } from '../src/contracts.ts'
import { PASSPHRASE, UNITS_PER_ATOM, USDC_CONTRACT } from '../src/network.ts'
import { axisSend, tokenRead } from './axis.ts'
import { buyUsdc, fund, ledger, server, sleep, usdcAtoms } from './chain.ts'
// Not context.ts: loading that one loads, or makes, every operator key.
import { record, ROOT, save } from './env.ts'
import { anchorOf, type Anchor } from './bot-anchors.ts'
import { calm, checkSettings, decide, filledClaims, glide, limitTick, nextWait, targetTick, WARMUP_SECS, WINDOW_SECS, type Books, type Level, type Seen, type Settings, type Trade, zigzag, type Leg } from './bot-rules.ts'
import { botWallet } from './bot-wallet.ts'
import { log, message } from './log.ts'

const KEY_FILE = join(homedir(), '.config/eros-stellar/bot.key')
const PASS_MS = 10_000, DAY = 86_400, UNIT = 1_000_000

function wallet(make = false): Keypair {
  const secret = process.env.EROS_BOT_SECRET?.trim() || (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, 'utf8').trim() : '')
  if (!secret && make) {
    const k = Keypair.random()
    mkdirSync(dirname(KEY_FILE), { recursive: true, mode: 0o700 })
    writeFileSync(KEY_FILE, `${k.secret()}\n`, { mode: 0o600, flag: 'wx' })
    return k
  }
  if (!secret) throw new Error('No bot wallet. Set EROS_BOT_SECRET or run: npx tsx ops/bot.ts wallet')
  return botWallet(secret, record().roles)
}

interface Market { slug: string; id: Uint8Array; tau: number; strike: number; anchor: Anchor; s: Settings; yes: AxisPair; no: AxisPair }
const at = <N extends ContractName>(n: N) => connect(n, record().steps[`deploy:${n}`]!.address as string)

async function load(): Promise<Market[]> {
  const all = JSON.parse(readFileSync(join(ROOT, 'clients/ops/bots.json'), 'utf8')) as Record<string, Settings & { anchor: Anchor }>
  const native = at('native'), config = await read(native.config())
  return Promise.all(Object.entries(all).map(async ([slug, { anchor, ...s }]) => {
    checkSettings(s)
    const m = record().markets[slug]
    if (!m) throw new Error(`${slug} is not listed in this deployment`)
    const file = JSON.parse(readFileSync(join(ROOT, `clients/ops/markets/${slug}.json`), 'utf8'))
    const id = new Uint8Array(Buffer.from(m.id as string, 'hex')), vault = await read(native.vault({ market_id: id }))
    const pair = (side: 'yes' | 'no') => axisPair(AXIS_TESTNET, config as never, { ...vault, resolved: false } as never, side)
    return { slug, id, tau: Number(m.tau), strike: Number(file.feed?.target), anchor, s, yes: pair('yes'), no: pair('no') }
  }))
}

/** The best price on each side that `me` can trade with, and the orders standing at it. */
async function touch(pair: AxisPair, me: string) {
  const { book, orders } = await axisVerifiedBook(pair), mine = new Set(orders.filter((o) => o.owner === me).map((o) => o.id))
  const side = (rows: readonly { id: bigint; priceWad: bigint; units: bigint }[], up: boolean) => {
    const others = rows.filter((r) => !mine.has(r.id)), best = others[0]
    if (!best) return {}
    // A buyer rounds the price up to a tick and a seller down, so the order stays inside the limit sent.
    const tick = Number((best.priceWad + (up ? 10n ** 15n - 1n : 0n)) / 10n ** 15n), at = others.filter((r) => r.priceWad === best.priceWad).slice(0, 5)
    return { level: { tick, claims: Number(at.reduce((n, r) => n + r.units, 0n)) / UNIT } as Level, ids: at.map((r) => r.id) }
  }
  return { bid: side(book.bids, false), ask: side(book.asks, true) }
}

interface Memory { centre?: number; leg?: Leg; at: number; due: number; seen: Seen[]; spent: { at: number; usdc: number }[] }
const memory = new Map<string, Memory>()

async function pass(m: Market, k: Keypair, send: boolean) {
  const me = k.publicKey(), lens = at('lens'), now = Math.floor(Date.now() / 1000)
  const mem = memory.get(m.slug) ?? { at: now, due: now + WARMUP_SECS, seen: [], spent: [] }
  memory.set(m.slug, mem)
  if (m.tau - now < DAY) return { skip: 'the last day before the end' }
  const risk = await read(lens.market_risk({ market_id: m.id }))
  if (!risk.index_available || risk.stage !== 0 || risk.monitor_restricted) { mem.seen = []; return { skip: 'the market has no live price or is restricted' } }
  // Watch the book itself. The contract judges sudden moves by it, and the index is a slower average.
  const yes = await touch(m.yes, me)
  if (!yes.bid.level || !yes.ask.level) return { skip: 'the YES book has no two-sided price' }
  const mid = (yes.bid.level.tick + yes.ask.level.tick) / 2
  mem.seen = [...mem.seen, { at: now, tick: mid }].filter((x) => now - x.at < 3 * WINDOW_SECS)
  if (send && now < mem.due) return null
  if (send && !calm(mem.seen, now)) return { skip: 'the price is moving fast, or was not watched long enough' }
  const anchor = await anchorOf(m.slug, m.anchor, m.strike, now, m.tau)
  const [no, yesUnits, noUnits, usdc] = await Promise.all([touch(m.no, me), tokenRead(me, m.yes.outcome, 'balance', me), tokenRead(me, m.no.outcome, 'balance', me),
    tokenRead(me, USDC_CONTRACT, 'balance', me).catch(() => 0n)]) // no USDC trustline yet
  const held = { yes: Number(yesUnits) / UNIT, no: Number(noUnits) / UNIT }
  const { target: goal, reached } = targetTick(anchor.tick, 0, mid, held.yes - held.no, m.s)
  mem.centre = glide(mem.centre ?? mid, goal, now - mem.at, m.s.glidePerHour)
  mem.at = now
  const leg = mem.leg = zigzag(mem.leg, mid, mem.centre, m.s.swing, Math.random())
  // To keep moving the bot accepts the maker's spread, so it aims just past it. This is what the zigzag costs.
  const target = leg.up ? Math.max(leg.turn, mid + m.s.minGap) : Math.min(leg.turn, mid - m.s.minGap)
  mem.spent = mem.spent.filter((x) => now - x.at < DAY)
  const books: Books = { yes: { bid: yes.bid.level, ask: yes.ask.level }, no: { bid: no.bid.level, ask: no.ask.level } }
  const trade = decide({ target, mid, held, usdc: Number(usdc / UNITS_PER_ATOM) / UNIT, spentToday: mem.spent.reduce((n, x) => n + x.usdc, 0), books }, m.s, Math.random())
  const facts = { mid, going: leg.up ? 'up' : 'down', turn: Math.round(leg.turn), centre: Math.round(mem.centre), goal, anchor: anchor.tick, anchorInReach: reached, ...anchor.why, heldYes: held.yes, heldNo: held.no }
  mem.due = now + nextWait(m.s, Math.random())
  if (typeof trade === 'string') return { ...facts, skip: trade }
  const book = trade.token === 'yes' ? yes : no
  return { ...facts, trade, ...await take(m[trade.token], trade, (trade.buy ? book.ask : book.bid).ids!, k, send, mem) }
}

/** Trade only against the orders just checked, at their price or better. What does not fill is dropped, never left standing. */
async function take(pair: AxisPair, t: Trade, orders: bigint[], k: Keypair, send: boolean, mem: Memory) {
  const l = await ledger()
  const call = axisTrade(pair, { trader: k.publicKey(), buy: t.buy, kind: 'ioc', lots: BigInt(t.claims) * 1000n, tick: limitTick(t), now: l.time, orders, approveUntil: l.sequence + 100 })
  if (!send) {
    const tx = await server.prepareTransaction(axisTransaction(await server.getAccount(k.publicKey()), PASSPHRASE, call, l.time, '1000000'))
    return { simulated: true, feeXlm: Number(tx.fee) / 1e7 }
  }
  // Count it first. If the answer is lost, the trade may still have happened.
  mem.spent.push({ at: Number(l.time), usdc: t.claims * t.tick / 1000 })
  const done = await axisSend(k, call), filled = filledClaims(t.buy, done.value)
  return { tx: done.hash, filled, ...filled === 0 && { error: 'the trade filled nothing' } }
}

async function run(k: Keypair) {
  let stop = false
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { stop = true })
  // A busy network at the start is no reason to give up.
  let list: Market[] | undefined
  while (!list && !stop) try { list = await load() } catch (e) { log('bot', 'start', { error: message(e) }); for (let left = 15_000; left > 0 && !stop; left -= 500) await sleep(500) }
  if (!list) return
  // Trades that the app cannot recognise would count as traffic from people.
  if (!record().bots?.includes(k.publicKey())) throw new Error('This wallet is not in the deployment record. Run: npx tsx ops/bot.ts wallet')
  log('bot', 'started', { address: k.publicKey(), markets: list.map((m) => m.slug) })
  while (!stop) {
    // One after the other: it is one wallet.
    for (const m of list) {
      if (stop) break
      if (process.env.EROS_BOT_PAUSED === '1') continue
      try { const r = await pass(m, k, true); if (r) log('bot', m.slug, r) } catch (e) { log('bot', m.slug, { error: message(e) }) }
    }
    for (let left = PASS_MS; left > 0 && !stop; left -= 500) await sleep(500)
  }
  log('bot', 'stopped')
}

const [action, arg] = process.argv.slice(2)
if (action === 'wallet') {
  const address = wallet(true).publicKey(), d = record()
  // The app reads this list to label the bot's trades. ops/manifest.ts passes it on.
  if (!d.bots?.includes(address)) save({ ...d, bots: [...(d.bots ?? []), address] })
  log('bot', 'wallet', { address, key: process.env.EROS_BOT_SECRET ? 'EROS_BOT_SECRET' : KEY_FILE })
}
else if (action === 'fund') {
  const k = wallet(), usdc = Number(arg)
  if (!Number.isInteger(usdc) || usdc < 1 || usdc > 2000) throw new Error('fund <1-2000>')
  await fund(k.publicKey())
  log('bot', 'funded', { tx: (await buyUsdc(k, String(usdc), '9000')).hash, usdc: Number(await usdcAtoms(k.publicKey())) / UNIT })
} else if (action === 'check') {
  const k = wallet()
  for (const m of await load()) log('bot', m.slug, await pass(m, k, false).catch((e) => ({ error: message(e) })) ?? {})
} else if (action === 'run') await run(wallet())
else throw new Error('Actions: wallet, fund <usdc>, check, run')

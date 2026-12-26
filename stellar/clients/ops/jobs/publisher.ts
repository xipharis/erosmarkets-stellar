// INDEX publisher: reads the market's own YES book on AXIS, signs the price and submits it.
import { axisIndex } from '../../src/axis.ts'
import { read } from '../../src/contracts.ts'
import { observationDigest, type Observation } from '../../src/signing.ts'
import { as, at, k, type Market, send, view } from '../context.ts'

export async function publish(m: Market) {
  // Every order, balance and allowance behind the price is read on chain at one ledger; a stale or partial read throws.
  const [state, { s, now }] = await Promise.all([read(view('lens').market_state({ market_id: m.id })), axisIndex(m.yes, m.depthNLots, m.maxSpreadWad)])
  // A halted market takes no more prices, even before its scheduled end.
  if (!state.active || state.phase !== 0) return null
  if (now.time >= m.tau) return null
  const o: Observation = { source_id: m.sourceId, sequence: BigInt(now.sequence), observed_at: now.time, published_at: now.time, price_wad: s.priceWad,
    impact_bid_wad: s.bidWad, impact_ask_wad: s.askWad, bid_depth_lots: s.bidLots, ask_depth_lots: s.askLots, source_rules_hash: m.rulesHash }
  const signature = new Uint8Array(k.index.sign(observationDigest(at('vault'), m.id, o)))
  const { hash } = await send('index', () => as('account', 'index').submit_observation({ market_id: m.id, observation: o, signature }))
  return { price: Number(s.priceWad / 10n ** 14n) / 10_000, valid: s.valid, reason: s.reason, bidLots: s.bidLots, askLots: s.askLots, tx: hash }
}

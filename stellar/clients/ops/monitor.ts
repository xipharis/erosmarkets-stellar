// The monitor's two manual powers over one market. A price move of more than 0.10 in five minutes also restricts it, and
// only this command lifts that: a person first decides that the move is understood.
//   npx tsx ops/monitor.ts <slug> restrict | clear
import { read } from '../src/contracts.ts'
import { run } from './chain.ts'
import { addr, as, markets } from './context.ts'
import { log } from './log.ts'

const [slug, action] = process.argv.slice(2), m = (await markets()).find((x) => x.slug === slug)
if (!m || (action !== 'restrict' && action !== 'clear')) throw new Error('usage: monitor.ts <slug> restrict|clear')
const args = { caller: addr('monitor'), market_id: m.id, reason: new Uint8Array(32) }, engine = as('engine', 'monitor')
new TextEncoder().encodeInto(`operator-${action}`, args.reason)
const { hash } = await run(() => action === 'clear' ? engine.clear_reduce_only(args) : engine.request_reduce_only(args))
log('monitor', m.slug, { action, tx: hash, stage: (await read(as('lens', 'monitor').market_risk({ market_id: m.id }))).stage })

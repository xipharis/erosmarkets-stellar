// The off-chain side of one testnet deployment, in one process: the market cycle (prices, upkeep, market maker),
// settlement and rent. Each role signs with its own account, and a failure in one market or job never stops the others.
//   npx tsx ops/operator.ts
import { sleep } from './chain.ts'
import { markets, type Market } from './context.ts'
import { signedAgo, untilQuiet } from './guard.ts'
import { did, serve } from './health.ts'
import { cycle } from './jobs/keeper.ts'
import { panel } from './jobs/panel.ts'
import { resolve } from './jobs/resolver.ts'
import { log, message } from './log.ts'
import { renew } from './renew.ts'

let stop = false
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { stop = true })

/** Run `f` for every market at once, each no more often than once per `every` ms. New listings join on the next pass. */
async function loop(job: string, every: number, f: (m: Market) => Promise<unknown>, { afterEnd = false, stuckMin = 10 } = {}) {
  const busy = new Map<string, number>()
  const pass = async (m: Market) => {
    if (busy.has(m.hex)) return
    busy.set(m.hex, Date.now())
    try { const r = await f(m); did(job); if (r) log(job, m.slug, r as Record<string, unknown>) } catch (e) { log(job, m.slug, { error: message(e) }) }
    finally { busy.delete(m.hex) }
  }
  while (!stop) {
    // One market that hangs keeps only itself waiting.
    try {
      const open = (await markets()).filter((m) => afterEnd || BigInt(Math.floor(Date.now() / 1000)) < m.tau)
      if (!open.length) did(job)
      for (const m of open) void pass(m)
    } catch (e) { log(job, 'pass', { error: message(e) }) }
    // A request that never returns would freeze its market. Whatever restarts this process also clears that.
    if ([...busy.values()].some((since) => Date.now() - since > stuckMin * 60_000)) { log(job, `stuck for ${stuckMin} minutes, exiting`); process.exit(1) }
    for (let left = every; left > 0 && !stop; left -= 500) await sleep(500)
  }
  while (busy.size) await sleep(500)
}

async function rent() {
  while (!stop) {
    const r = await renew()
    if (!Object.values(r).some((x) => 'error' in x)) did('rent')
    if (Object.keys(r).length) log('rent', 'renewed', r)
    for (let i = 0; i < 6 * 3600 && !stop; i++) await sleep(1000)
  }
}

// Requests left open while the computer slept never answer. Start again with fresh ones; the chain holds all the state.
let tick = Date.now()
setInterval(() => {
  const gap = Date.now() - tick
  tick = Date.now()
  if (gap > 60_000) { log('operator', `paused for ${Math.round(gap / 1000)} s, restarting`); process.exit(1) }
}, 5_000).unref()

if (process.env.PORT) serve(Number(process.env.PORT))
if (process.env.EROS_TAKEOVER) log('operator', 'EROS_TAKEOVER is set: not checking for another operator')
else await untilQuiet({ signedAgo, stopped: () => stop })
log('operator', 'started')
await Promise.all([
  // Back to back: a trade is priced in by the cycle that starts after it.
  loop('market', 3_000, cycle),
  loop('oracle', 15_000, resolve, { afterEnd: true }),
  // Every model call has its own timeout and up to three retries, so a slow answer is not a hang.
  loop('panel', 30_000, panel, { afterEnd: true, stuckMin: 45 }),
  rent(),
])
log('operator', 'stopped')

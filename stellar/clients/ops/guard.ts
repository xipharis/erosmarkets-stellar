// One operator per deployment. Two would sign with the same accounts and reject each other's transactions, and a new
// release often starts before the old one has stopped. The chain shows the other one, wherever it runs.
import { ledger, server, sleep } from './chain.ts'
import { record } from './env.ts'
import { log, message } from './log.ts'

/** In every open market the operator's keeper and index accounts sign several times a minute; the longest silence measured was 55 seconds. */
export const QUIET_SECS = 90
const POLL_MS = 5_000, TELL_MS = 30_000

/** Seconds since the keeper or index account last signed a transaction, by the network's clock. */
export async function signedAgo(): Promise<number> {
  const { roles } = record(), [{ time: now }, ...entries] = await Promise.all([ledger(), ...[roles.keeper!, roles.index!].map((a) => server.getAccountEntry(a))])
  // Set by the account's own transactions only, so a payment to it does not count. Absent until the first one.
  const last = entries.map(({ ext }) => ext.type === 'v1' && ext.v1.ext.type === 'v2' && ext.v1.ext.v2.ext.type === 'v3' ? ext.v1.ext.v2.ext.v3.seqTime : 0n)
  return Number(now - last.reduce((a, b) => a > b ? a : b))
}

/** Wait until no operator has signed for QUIET_SECS. After a crash that is our own last run, so a restart passes by itself. */
export async function untilQuiet({ signedAgo, stopped, wait = sleep }: { signedAgo: () => Promise<number>; stopped: () => boolean; wait?: (ms: number) => Promise<unknown> }) {
  for (let polls = 0; !stopped(); polls++) {
    let why: string
    try {
      const ago = await signedAgo()
      if (ago >= QUIET_SECS) return
      why = `an operator signed ${ago} seconds ago, here or elsewhere. Starting ${QUIET_SECS} seconds after the last signature; if this goes on, stop the other operator`
    } catch (e) { why = `cannot see when an operator last signed: ${message(e)}` }
    if (polls % (TELL_MS / POLL_MS) === 0) log('operator', 'waiting', { why, skip: 'EROS_TAKEOVER=1' })
    await wait(POLL_MS)
  }
}

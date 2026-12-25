// The last closed ledger: the only clock the contracts accept.
export interface ClosedLedger { sequence: number; time: bigint }
type Ask = <T>(method: 'getHealth' | 'getLatestLedger') => Promise<T>

/** `getHealth` names the last ledger in 200 bytes. `getLatestLedger` also sends everything in that ledger, up to a
 * megabyte, so it is only the fallback for an RPC server whose health report has no close time. */
export async function lastLedger(ask: Ask): Promise<ClosedLedger> {
  const h = await ask<{ latestLedger?: number; latestLedgerCloseTime?: string | number }>('getHealth')
  if (h.latestLedger && h.latestLedgerCloseTime) return { sequence: h.latestLedger, time: BigInt(h.latestLedgerCloseTime) }
  const l = await ask<{ sequence: number; closeTime?: string }>('getLatestLedger')
  if (!l.closeTime) throw new Error('RPC returned no ledger time')
  return { sequence: l.sequence, time: BigInt(l.closeTime) }
}

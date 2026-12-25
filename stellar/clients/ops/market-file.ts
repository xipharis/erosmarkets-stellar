// What a file in ops/markets says, worked out without keys or a network. Dummy markets ask about a Stellar ledger that
// is chosen when they are listed. A real market names its own end, its feed parameter and the value that marks the feed final.
import type { FeedSpec } from '../../../oracle/src/feedspec/index.ts'

export interface MarketFile {
  slug: string; short: string; category: string; dummy: boolean; question: string; rules: string
  /** The app stops offering new positions here. The chain and the operator treat the market as before. */
  archived?: boolean
  endsAt?: string; source?: { name: string; url: string }; evidenceHosts: string[]
  feed?: { urlTemplate: string; urlParam?: string; finalPath: string; finalValue?: string; valuePath: string; valueType?: number; decimals?: number
    op: number; target: string; bufferSecs: number; l1TimeoutSecs: number }
}

/** The scheduled end in Unix seconds. A fixed end comes from the file and cannot be overridden by hand. */
export function endOf(m: MarketFile, now: number, hours?: string): number {
  if (!m.endsAt) {
    if (!m.dummy) throw new Error(`${m.slug}: a real market needs endsAt`)
    return now + Math.round(Number(hours ?? '24.5') * 3600)
  }
  if (hours !== undefined) throw new Error(`${m.slug} ends at ${m.endsAt}; do not pass hours`)
  const tau = Date.parse(m.endsAt) / 1000
  if (!Number.isSafeInteger(tau)) throw new Error(`${m.slug}: endsAt is not a time in whole seconds`)
  if (tau <= now) throw new Error(`${m.slug} already ended at ${m.endsAt}`)
  return tau
}

export function feedOf(m: MarketFile, ledger?: number): FeedSpec | undefined {
  const f = m.feed
  if (!f) return undefined
  const fallback = m.dummy && ledger !== undefined ? String(ledger) : undefined
  const urlParam = f.urlParam ?? fallback, finalValue = f.finalValue ?? fallback
  if (urlParam === undefined || finalValue === undefined) throw new Error(`${m.slug}: the feed needs urlParam and finalValue`)
  return { urlTemplate: f.urlTemplate, urlParam, authRef: `0x${'00'.repeat(32)}`, finalPath: f.finalPath, finalValue, valuePath: f.valuePath,
    valueType: f.valueType ?? 1, decimals: f.decimals ?? 0, op: f.op, target: f.target, bufferSecs: f.bufferSecs, l1TimeoutSecs: f.l1TimeoutSecs }
}

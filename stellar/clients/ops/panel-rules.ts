// When the panel may run. Kept apart from the job so it can be tested without a deployment.
import { KEYS, parseModel } from '../../../oracle/src/panel/registry.ts'

const FIRST_WAIT_SECS = 15n * 60n

/** Without a key a model only abstains, and the oracle would record that as an answer. Refuse to run instead. */
export function checkKeys(models: readonly string[], keys: Record<string, string | undefined>) {
  const missing = [...new Set([...models.map((m) => KEYS[parseModel(m).provider]), KEYS.groq])].filter((k) => !keys[k])
  if (missing.length) throw new Error(`The panel needs ${missing.join(', ')} in .env.`)
}

/** One run per entry into a panel state; a "not yet" majority or a failure waits 15 minutes, then 30, and so on. */
export class Schedule {
  private readonly tried = new Map<string, { runs: number; next: bigint }>()
  start(entry: string, now: bigint): boolean {
    const t = this.tried.get(entry) ?? { runs: 0, next: 0n }
    if (now < t.next) return false
    this.tried.set(entry, { runs: t.runs + 1, next: now + (FIRST_WAIT_SECS << BigInt(t.runs)) })
    return true
  }
}

const MIN_CALL_MS = 30_000, MAX_CALL_MS = 300_000
/** How long one model call may take so that a first try, three retries and the waits between them fit in the time left. */
export function callTimeoutMs(secondsLeft: bigint): number {
  return Math.max(MIN_CALL_MS, Math.min(MAX_CALL_MS, Math.floor(Number(secondsLeft) * 1000 / 6)))
}

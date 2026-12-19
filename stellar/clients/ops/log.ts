/** One JSON line per event. Values never include keys. */
export function log(job: string, event: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), job, event, ...data }, (_, v) => typeof v === 'bigint' ? v.toString() : v))
}
export const message = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' ? JSON.stringify(e, (_, v) => typeof v === 'bigint' ? v.toString() : v) : String(e)).split('\n')[0]!.slice(0, 300)

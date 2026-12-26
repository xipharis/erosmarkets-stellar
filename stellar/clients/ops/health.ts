// GET /health for the platform and for people. `ok` says that market cycles are completing. The HTTP status says whether
// a restart could help: a fresh start gets time to wait for the previous operator and finish a first cycle, because a
// platform that restarted it before then would do so forever.
import { createServer } from 'node:http'

const RECENT_MS = 5 * 60_000, START_MS = 10 * 60_000
const started = Date.now(), last = new Map<string, number>()

/** A job finished a pass without an error. */
export const did = (job: string, at = Date.now()) => { last.set(job, at) }

export function health(now = Date.now(), jobs: ReadonlyMap<string, number> = last, since = started) {
  const market = jobs.get('market'), ok = market !== undefined && now - market < RECENT_MS
  const state = ok ? 'running' : market === undefined && now - since < START_MS ? 'starting' : 'stale'
  return { status: state === 'stale' ? 503 : 200, body: { ok, state, lastSuccessSecondsAgo: Object.fromEntries([...jobs].map(([job, at]) => [job, Math.round((now - at) / 1000)])) } }
}

export function serve(port: number) {
  const server = createServer((req, res) => {
    const { status, body } = req.url === '/health' ? health() : { status: 404, body: { error: 'Not found' } }
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
  }).listen(port)
  server.unref() // never the reason the process stays alive
  return server
}

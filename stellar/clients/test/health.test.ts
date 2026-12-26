import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { did, health, serve } from '../ops/health.ts'

const MIN = 60_000
const at = (now: number, jobs: Record<string, number>) => { const { status, body } = health(now, new Map(Object.entries(jobs)), 0); return [status, body.ok, body.state] }

test('ok means a market cycle finished in the last five minutes', () => {
  assert.deepEqual(at(20 * MIN, { market: 15 * MIN + 1 }), [200, true, 'running'])
  assert.deepEqual(at(20 * MIN, { market: 15 * MIN }), [503, false, 'stale'])
  assert.deepEqual(at(20 * MIN, { oracle: 20 * MIN, rent: 20 * MIN }), [503, false, 'stale']) // other jobs do not count
})

test('a fresh start is not ok yet, but gets ten minutes before the platform may restart it', () => {
  assert.deepEqual(at(0, {}), [200, false, 'starting'])
  assert.deepEqual(at(10 * MIN - 1, { oracle: 1 }), [200, false, 'starting'])
  assert.deepEqual(at(10 * MIN, {}), [503, false, 'stale'])
  assert.deepEqual(at(6 * MIN, { market: 1 * MIN }), [503, false, 'stale']) // it worked and then stopped
})

test('the endpoint answers with ages per job and nothing else', async () => {
  const server = serve(0)
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  did('market', Date.now() - 12_000)
  const r = await fetch(`${url}/health`)
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { ok: true, state: 'running', lastSuccessSecondsAgo: { market: 12 } })
  assert.equal((await fetch(`${url}/`)).status, 404)
  server.close()
  server.closeAllConnections()
})

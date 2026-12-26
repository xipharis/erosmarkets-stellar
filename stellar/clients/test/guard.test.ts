import assert from 'node:assert/strict'
import { test } from 'node:test'
import { QUIET_SECS, untilQuiet } from '../ops/guard.ts'

/** Run the guard on a clock that only its own waiting moves. `signedAt` tells when an operator last signed, at any second. */
async function run(signedAt: (now: number) => number, { stopAt = Infinity } = {}) {
  let now = 0
  const lines: string[] = [], print = console.log
  console.log = (l: string) => { lines.push(l) }
  try { await untilQuiet({ signedAgo: async () => now - signedAt(now), stopped: () => now >= stopAt, wait: async (ms) => { now += ms / 1000 } }) } finally { console.log = print }
  return { now, lines }
}

test('a deployment that has been quiet starts at once', async () => {
  assert.deepEqual(await run(() => -QUIET_SECS), { now: 0, lines: [] })
})

test('a restart after a crash passes by itself within two minutes', async () => {
  const { now, lines } = await run(() => 0)
  assert.equal(now, 90)
  assert.match(lines[0]!, /signed 0 seconds ago.*EROS_TAKEOVER=1/)
  assert.equal(lines.length, 3) // every 30 seconds
})

test('while another operator works the new one waits, and takes over once it stops', async () => {
  const { now } = await run((t) => Math.min(t - t % 55, 550)) // signs every 55 seconds until it stops
  assert.equal(now, 640)
})

test('a stop request ends the wait', async () => {
  assert.equal((await run((t) => t, { stopAt: 20 })).now, 20)
})

test('an unreachable network is not read as silence', async () => {
  const { now, lines } = await run((t) => { if (t < 60) throw new Error('RPC is away'); return -100 })
  assert.equal(now, 60)
  assert.match(lines[0]!, /cannot see when an operator last signed: RPC is away/)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lastLedger } from '../src/ledger.ts'

const rpc = (answers: Record<string, unknown>) => {
  const asked: string[] = []
  return { asked, ask: async <T>(m: string) => { asked.push(m); if (!(m in answers)) throw new Error(`unexpected ${m}`); return answers[m] as T } }
}

test('the clock comes from the small health report alone', async () => {
  const r = rpc({ getHealth: { status: 'healthy', latestLedger: 6436397, latestLedgerCloseTime: '1798205644' } })
  assert.deepEqual(await lastLedger(r.ask), { sequence: 6436397, time: 1798205644n })
  assert.deepEqual(r.asked, ['getHealth'])
})

test('a server whose health report has no close time is asked for the ledger', async () => {
  const r = rpc({ getHealth: { status: 'healthy', latestLedger: 7 }, getLatestLedger: { sequence: 8, closeTime: '99' } })
  assert.deepEqual(await lastLedger(r.ask), { sequence: 8, time: 99n })
})

test('a missing time is an error, never a guess', async () => {
  await assert.rejects(lastLedger(rpc({ getHealth: {}, getLatestLedger: { sequence: 8 } }).ask), /no ledger time/)
  await assert.rejects(lastLedger(rpc({}).ask), /unexpected getHealth/)
})

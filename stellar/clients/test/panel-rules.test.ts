// Expected times are worked out by hand from the rule: run at once, then wait 15 minutes, 30 minutes, 1 hour.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { callTimeoutMs, checkKeys, Schedule } from '../ops/panel-rules.ts'

test('a market is asked once, then again after 15, 30 and 60 minutes', () => {
  const s = new Schedule(), t = 1_000_000n
  assert.equal(s.start('a', t), true)
  assert.equal(s.start('a', t + 899n), false)
  assert.equal(s.start('a', t + 900n), true)
  assert.equal(s.start('a', t + 900n + 1799n), false)
  assert.equal(s.start('a', t + 900n + 1800n), true)
  assert.equal(s.start('a', t + 900n + 1800n + 3599n), false)
  assert.equal(s.start('a', t + 900n + 1800n + 3600n), true)
})

test('a new attempt of the same market does not wait for the old one', () => {
  const s = new Schedule()
  assert.equal(s.start('market:attempt 1', 5n), true)
  assert.equal(s.start('market:attempt 2', 6n), true)
  assert.equal(s.start('market:attempt 1', 7n), false)
})

test('the panel refuses to run without every key it needs, and names them', () => {
  const models = ['google:gemini-3.8-flash@2026-10-03', 'aicredits:anthropic/claude-sonnet-5.5@2026-10-04']
  assert.throws(() => checkKeys(models, { GEMINI_API_KEY: 'x' }), /CREDITED_API_KEY, GROQ_API_KEY/) // Groq also runs the injection check
  assert.throws(() => checkKeys(models, { GEMINI_API_KEY: 'x', CREDITED_API_KEY: 'x', GROQ_API_KEY: '' }), /needs GROQ_API_KEY/)
  assert.doesNotThrow(() => checkKeys(models, { GEMINI_API_KEY: 'x', CREDITED_API_KEY: 'x', GROQ_API_KEY: 'x' }))
})

test('a slow model cannot use up the panel\'s window', () => {
  // Four tries plus the default waits of 5, 15 and 45 seconds, against a ten-minute window.
  const ms = callTimeoutMs(600n)
  assert.equal(ms, 100_000)
  assert.ok(4 * ms + 65_000 < 600_000)
  assert.equal(callTimeoutMs(86_400n), 300_000, 'thinking models get up to five minutes when there is time')
  assert.equal(callTimeoutMs(-5n), 30_000)
})

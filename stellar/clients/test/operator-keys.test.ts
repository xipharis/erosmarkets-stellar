import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Keypair } from '@stellar/stellar-sdk'
import { OPERATOR_ROLES, operatorKeys, ROLES } from '../ops/env.ts'

const CLIENTS = join(import.meta.dirname, '..')
const fake = Object.fromEntries(ROLES.map((r) => [r, Keypair.random()])) as Record<(typeof ROLES)[number], Keypair>
const roles = Object.fromEntries(ROLES.map((r) => [r, fake[r].publicKey()]))
const secret = (names: readonly (typeof ROLES)[number][], change: Record<string, string> = {}) => JSON.stringify({ ...Object.fromEntries(names.map((r) => [r, fake[r].secret()])), ...change })
/** The refusal, which must never repeat a key. */
function refusal(value: string) {
  try { operatorKeys(value, roles) } catch (e) { assert.doesNotMatch(String((e as Error).stack), /S[A-Z2-7]{20,}/); return (e as Error).message }
  return assert.fail('accepted')
}
/** Run one operator script with an empty home folder and nothing else from this machine's environment. */
function script(args: string[], env: Record<string, string>) {
  const home = mkdtempSync(join(tmpdir(), 'eros-home-'))
  try {
    const r = spawnSync(process.execPath, ['--import', 'tsx', ...args], { cwd: CLIENTS, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, HOME: home, ...env } })
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, written: readdirSync(home) }
  } finally { rmSync(home, { recursive: true }) }
}

test('the operator accepts exactly its own keys', () => {
  const k = operatorKeys(secret(OPERATOR_ROLES), roles)
  assert.deepEqual(Object.keys(k), [...OPERATOR_ROLES])
  for (const r of OPERATOR_ROLES) assert.equal(k[r].publicKey(), roles[r])
})

test('a missing, wrong, unreadable or unwanted key is refused by role, without showing any key', () => {
  assert.match(refusal(''), /no key for keeper, index, maker, attestor, reporter1, reporter2/)
  assert.match(refusal(secret(OPERATOR_ROLES.filter((r) => r !== 'maker'))), /no key for maker\./)
  assert.match(refusal(secret(OPERATOR_ROLES, { index: Keypair.random().secret() })), /does not match .*testnet\.json for index\./)
  assert.match(refusal(secret(OPERATOR_ROLES, { index: fake.index.secret().slice(0, -1) })), /unreadable key for index\./)
  assert.match(refusal(secret(ROLES)), /must not have: governance, guardian, treasury/)
  assert.match(refusal(fake.index.secret()), /is not JSON\./)
})

test('no job signs with a role outside the operator\'s list', () => {
  const jobs = readdirSync(join(CLIENTS, 'ops/jobs')).map((f) => `jobs/${f}`)
  for (const f of ['operator.ts', 'renew.ts', 'guard.ts', 'context.ts', ...jobs]) {
    const named = [...readFileSync(join(CLIENTS, 'ops', f), 'utf8').matchAll(/\bk\.(\w+)|'(\w+)'/g)].map((m) => m[1] ?? m[2]!)
    assert.deepEqual(named.filter((r) => (ROLES as readonly string[]).includes(r) && !(OPERATOR_ROLES as readonly string[]).includes(r)), [], f)
  }
})

test('without its keys the operator stops at once and writes none', () => {
  const r = script(['ops/operator.ts'], { EROS_OPERATOR_KEYS: '' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /EROS_OPERATOR_KEYS has no key for keeper/)
  assert.deepEqual([r.stdout, r.written], ['', []])
})

test('the export makes no keys, and exports none that belong to another deployment', () => {
  const none = script(['ops/operator-keys.ts'], {})
  assert.match(none.stderr, /no key for keeper/)
  assert.deepEqual([none.status, none.stdout, none.written], [1, '', []])

  const dir = mkdtempSync(join(tmpdir(), 'eros-keys-'))
  try {
    writeFileSync(join(dir, 'all.json'), secret(ROLES))
    const other = script(['ops/operator-keys.ts', join(dir, 'operator.json')], { EROS_KEYS: join(dir, 'all.json') })
    assert.match(other.stderr, /does not match/)
    assert.deepEqual([other.status, other.stdout, readdirSync(dir)], [1, '', ['all.json']])
  } finally { rmSync(dir, { recursive: true }) }
})

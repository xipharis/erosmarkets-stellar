// Keys live outside the repository, readable by the owner only. The deployment record holds public data.
import { Keypair } from '@stellar/stellar-sdk'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
export const WASM = process.env.EROS_WASM ?? join(ROOT, 'artifacts/wasm')
const NAME = process.env.EROS_DEPLOYMENT ?? 'testnet'
if (!/^[a-z0-9-]+$/.test(NAME)) throw new Error('EROS_DEPLOYMENT: lower-case letters, digits and dashes')
const KEYS = process.env.EROS_KEYS ?? join(homedir(), '.config/eros-stellar', `${NAME}.keys.json`)
const RECORD = join(ROOT, 'deployments', `${NAME}.json`)

/** One key per role. On this test network a single operator holds all of them; the README says so. */
export const ROLES = ['governance', 'guardian', 'treasury', 'allocator', 'monitor', 'arbiter', 'watchdog', 'lp', 'maker', 'alice', 'bob', 'keeper',
  'index', 'attestor', 'reporter1', 'reporter2', 'reporter3', 'member1', 'member2', 'member3', 'resolver1', 'resolver2', 'resolver3'] as const
export type Role = (typeof ROLES)[number]

export function keys(): Record<Role, Keypair> {
  mkdirSync(dirname(KEYS), { recursive: true, mode: 0o700 })
  const saved: Record<string, string> = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, 'utf8')) : {}
  const missing = ROLES.filter((r) => !saved[r])
  for (const r of missing) saved[r] = Keypair.random().secret()
  if (missing.length) { writeFileSync(KEYS, JSON.stringify(saved, null, 1), { mode: 0o600 }); chmodSync(KEYS, 0o600) }
  return Object.fromEntries(ROLES.map((r) => [r, Keypair.fromSecret(saved[r]!)])) as Record<Role, Keypair>
}

export type Step = { tx: string[]; at: string; [k: string]: unknown }
export type Deployment = { network: 'testnet'; roles: Record<string, string>; steps: Record<string, Step>; markets: Record<string, Record<string, unknown>>; replaced?: unknown[] }
export function record(): Deployment {
  return existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) : { network: 'testnet', roles: {}, steps: {}, markets: {} }
}
export function save(d: Deployment) {
  mkdirSync(dirname(RECORD), { recursive: true })
  writeFileSync(RECORD, `${JSON.stringify(d, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2)}\n`)
}

// Deploy every contract to Stellar testnet and configure the oracle. Safe to rerun: finished steps are recorded in
// deployments/<name>.json with their transaction hashes and skipped.
//   npx tsx ops/deploy.ts
import { Operation, hash } from '@stellar/stellar-sdk'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLIENTS, connect, keySigner, read, type Addresses, type ContractName } from '../src/contracts.ts'
import { ATOMS, PASSPHRASE, RPC_URL, USDC_CONTRACT } from '../src/network.ts'
import { buyUsdc, fund, run, submit, usdcAtoms } from './chain.ts'
import { metadataSuffix } from '../../workflows/resolution/metadata.ts'
import { ROLES, WASM, keys, record, save, type Role, type Step } from './env.ts'

const k = keys(), d = record()
const pub = (r: Role) => k[r].publicKey()
const raw = (r: Role) => new Uint8Array(k[r].rawPublicKey())
const wasm = (n: ContractName) => readFileSync(join(WASM, `eros_${n}.wasm`))
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

async function step(name: string, f: () => Promise<{ tx: string[]; [k: string]: unknown }>): Promise<Step> {
  if (d.steps[name]) return d.steps[name]!
  const r: Step = { ...await f(), at: new Date().toISOString() }
  d.steps[name] = r
  save(d)
  console.log(`${name}  ${r.tx.join(' ')}`)
  return r
}

d.roles = Object.fromEntries(ROLES.map((r) => [r, pub(r)]))
await step('accounts', async () => { await Promise.all(ROLES.map((r) => fund(pub(r)))); return { tx: [] } })

// The lens only reads, and nothing on chain refers to it, so a new build simply takes its place.
const lensWas = d.steps['wasm:lens'], lensNow = hex(new Uint8Array(hash(wasm('lens'))))
if (lensWas && lensWas.hash !== lensNow) {
  d.replaced = [...(d.replaced ?? []), { contract: 'lens', address: d.steps['deploy:lens']!.address, hash: lensWas.hash }]
  delete d.steps['wasm:lens']; delete d.steps['deploy:lens']
}

const NAMES = Object.keys(CLIENTS) as ContractName[]
// Uploads are independent, so each comes from its own account.
await Promise.all(NAMES.map((n, i) => step(`wasm:${n}`, async () => {
  const code = wasm(n)
  const t = await submit(k[ROLES[i]!], [Operation.uploadContractWasm({ wasm: code })], true)
  return { tx: [t.hash], hash: hex(new Uint8Array(hash(code))), bytes: code.length }
})))

const gov = keySigner(k.governance)
async function deploy(n: ContractName, args: Record<string, unknown>) {
  const s = await step(`deploy:${n}`, async () => {
    const C = CLIENTS[n] as unknown as { deploy(a: unknown, o: unknown): Promise<import('@stellar/stellar-sdk').contract.AssembledTransaction<{ options: { contractId: string } }>> }
    const t = await (await C.deploy(args, { ...gov, wasmHash: d.steps[`wasm:${n}`]!.hash, networkPassphrase: PASSPHRASE, rpcUrl: RPC_URL })).signAndSend()
    return { tx: [t.sendTransactionResponse!.hash], address: t.result.options.contractId }
  })
  return s.address as string
}

// A claim's bond is fixed: 11.12% of the largest position a listed market may reach (500 claims of 1 USDC).
const MIN_BOND = 55_600_000n
const token = USDC_CONTRACT, governance = pub('governance')
const a = {} as Addresses
a.oracle = await deploy('oracle', { governance, guardian: pub('guardian'), token, lister: governance, sim_mode: true })
a.venue = await deploy('venue', { arbiter: pub('arbiter'), token, minimum_bond: MIN_BOND, burned_bond_bps: 5000 })
a.vault = await deploy('vault', { governance, token, treasury: pub('treasury'), registry: a.oracle, resolution_authority: a.oracle,
  backstop_allocator: pub('allocator'), pricing_profile: 1 })
for (const n of ['engine', 'trade', 'account', 'keeper', 'lens'] as const) a[n] = await deploy(n, { vault: a.vault })
a.native = await deploy('native', { init: { tag: 'Vault', values: [governance, a.oracle, token] } })

const as = <N extends ContractName>(n: N, r: Role) => connect(n, a[n], keySigner(k[r]))
const call = (name: string, f: () => ReturnType<typeof run>) => step(name, async () => { const r = await f(); return { tx: [r.hash], value: r.value ?? null } })
const vault = as('vault', 'governance'), oracle = as('oracle', 'governance')
await call('vault:modules', async () => run(vault.set_modules({ modules: [a.engine, a.trade, a.account, a.keeper] })))
await call('oracle:factory', async () => run(oracle.set_factory({ factory: a.engine })))
// Testnet timings. Economic floors (bond bps, reward) are the values the oracle suite uses.
// A market may run for the contract's longest listing horizon (29.96 days), plus time to resolve it.
const GLOBALS = {
  min_horizon_secs: 600, max_listing_horizon: 2_588_400, max_void_secs: 40 * 86_400, l2_min_secs: 60, l2_max_secs: 3600, buffer_min_secs: 60,
  buffer_max_secs: 900, l1_timeout_min_secs: 120, l1_timeout_max_secs: 21_600, t_min_secs: 60, bond_bps_floor: 1112, high_conf_floor_bps: 5000,
  max_claim_bytes: 16_384, dvm_round_secs: 300, dvm_max_rolls: 0, review_target_secs: 600, void_slack_secs: 600, retry_window_secs: 300,
  early_ttl_secs: 600, min_request_interval_secs: 60, heartbeat_max_age_secs: 900, delta_pmax_bps: 200, n_min: 150,
  review_limit_atoms: 1_668_000_000n, proposer_reward_atoms: 100n }
// Every change is a new version on chain. Markets already listed keep the version they were listed under.
const version = Number((await read(oracle.config())).globals_version)
const current = version ? await read(oracle.globals({ version })) as unknown as Record<string, unknown> : null
if (!current || Object.entries(GLOBALS).some(([key, v]) => String(current[key]) !== String(v)))
  await call(`oracle:globals-${version + 1}`, async () => run(oracle.set_globals({ g: GLOBALS as never })))
await call('oracle:limits', async () => run(oracle.set_limits({ max_per_market: 3n * MIN_BOND, max_open_disputes: 3 })))
await step('usdc:governance', async () => ({ tx: [(await buyUsdc(k.governance, '600', '9000')).hash] }))
await call('oracle:assertion-funds', async () => run(oracle.deposit({ from: governance, ledger: 0, amount: 400n * ATOMS })))
await call('oracle:watchdog-funds', async () => run(oracle.deposit({ from: governance, ledger: 1, amount: 170n * ATOMS })))

// Layer 3: one instance of the pinned Tholos build per challenge window, with three resolvers who decide disputes.
const THOLOS = { file: join(WASM, '../external/tholos.wasm'), sha256: '398b2054db393c749a776adb6e82a6d5a4b573eebed187d8eba2493043fcb718' }
const tholos = readFileSync(THOLOS.file)
if (hex(new Uint8Array(hash(tholos))) !== THOLOS.sha256) throw new Error('Unexpected Tholos build')
await step('wasm:tholos', async () => ({ tx: [(await submit(k.arbiter, [Operation.uploadContractWasm({ wasm: tholos })], true)).hash], hash: THOLOS.sha256, bytes: tholos.length }))
for (const secs of [60, 90, 180]) await call(`venue:tholos-${secs}`, async () => run(as('venue', 'arbiter').add_tholos_window({
  wasm_hash: Buffer.from(THOLOS.sha256, 'hex'), liveness_secs: BigInt(secs), resolvers: [pub('resolver1'), pub('resolver2'), pub('resolver3')] })))

// Layers 1 and 2: who may sign reports, panel results and reviews. Reports arrive through Chainlink's forwarder.
const sorted = (...r: Role[]) => r.map(raw).sort(Buffer.compare)
const workflow = new Uint8Array(hash(new TextEncoder().encode('eros-stellar:resolution:v1')))
const set = await call('oracle:trust-set', async () => run(oracle.create_cre_trust_set({ metadata_suffix: Buffer.from(metadataSuffix.slice(2), 'hex'), t: {
  production: false, workflow_ids: [workflow], reporters: sorted('reporter1', 'reporter2', 'reporter3'), report_threshold: 2, runner_attestor: raw('attestor'),
  committee: sorted('member1', 'member2', 'member3'), threshold: 2, watchdog: pub('watchdog'), venue: a.venue } })))
await call('oracle:activate-set', async () => run(oracle.activate_trust_set({ set_id: Number(set.value) })))

console.log(JSON.stringify(a, null, 1))
console.log('governance USDC atoms left', await usdcAtoms(governance), 'modules', await read(vault.modules()))

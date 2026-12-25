// Layer 2: three independent AI models judge the evidence, and the attestor signs their labels for the oracle.
// The evidence snapshot, prompts, injection checks, model calls and calibration are the oracle's existing panel
// runner; only reading the market and sending the result are Stellar's.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { buildUrl, type FeedSpec } from '../../../../oracle/src/feedspec/index.ts'
import { takeSnapshot } from '../../../../oracle/src/snapshotter/index.ts'
import { placeholderMaps } from '../../../../oracle/src/panel/calibration.ts'
import { scanSnapshot } from '../../../../oracle/src/panel/injection/index.ts'
import { askPanel } from '../../../../oracle/src/panel/models/index.ts'
import { loadPrompts } from '../../../../oracle/src/panel/prompts/index.ts'
import { evaluatePanel, Phase, type MarketView, type RunnerDeps } from '../../../../oracle/src/panel/runner.ts'
import { read } from '../../src/contracts.ts'
import { State, type Resolution } from '../../src/gen/eros_oracle/types.ts'
import { oracleDigest } from '../../src/signing.ts'
import { sleep } from '../chain.ts'
import { as, at, k, ledger, send, type Market, view } from '../context.ts'
import { ROOT } from '../env.ts'
import { callTimeoutMs, checkKeys, Schedule } from '../panel-rules.ts'

type Hex = `0x${string}`
const PAYER = 'attestor' as const
const ENV = join(ROOT, '../.env'), saved: Record<string, string | undefined> = existsSync(ENV) ? { ...parseEnv(readFileSync(ENV, 'utf8')) } : {}
/** Only the three model providers' keys leave the file. */
const env = Object.fromEntries(['CREDITED_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY'].map((n) => [n, process.env[n] ?? saved[n]]))
const hex = (b: Uint8Array): Hex => `0x${Buffer.from(b).toString('hex')}`
const bytes = (h: string) => new Uint8Array(Buffer.from(h.slice(2), 'hex'))
const text = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b)
const listing = (slug: string) => JSON.parse(readFileSync(join(ROOT, 'clients/ops/markets', `${slug}.json`), 'utf8')) as { ai: { models: string[] }; pages?: string[] }

async function stored(id: Hex) { return read(as('oracle', PAYER).market({ market_id: bytes(id) })) }

/** When the oracle stops waiting for the panel. */
function windowEnd(mk: Awaited<ReturnType<typeof stored>>, r: Resolution): bigint {
  if (r.state === State.L2Pending) return r.l2_started_at + BigInt(mk.listing.l2_deadline_secs)
  const early = r.early_started_at + BigInt(mk.early_ttl_secs)
  return r.state === State.EarlyCheck && early < mk.listing.tau ? early : mk.listing.tau
}

/** Ask the panel about one market. Nothing is sent. */
export async function judge(m: Market, phase: number) {
  const { ai, pages = [] } = listing(m.slug), id = hex(m.id), oracle = as('oracle', PAYER)
  checkKeys(ai.models, env)
  const [mk, r] = await Promise.all([stored(id), read(oracle.resolution({ market_id: m.id }))]), l = mk.listing
  const view: MarketView = { state: r.state, attempts: r.attempts, trustSetId: r.trust_set_id, l2StartedAt: r.l2_started_at, earlyStartedAt: r.early_started_at,
    tau: l.tau, hasFeed: l.feed.tag === 'Source', gateHash: hex(mk.gate_hash), l2DeadlineSecs: BigInt(l.l2_deadline_secs), earlyTtlSecs: BigInt(mk.early_ttl_secs) }
  const chain: RunnerDeps['chain'] = {
    now: async () => (await ledger()).time,
    market: async () => view,
    aiConfig: async () => ({ modelIdHashes: l.ai.model_id_hashes.map(hex), promptHash: hex(l.ai.prompt_hash), calibratorHash: hex(l.ai.calibrator_hash),
      categoryId: hex(l.ai.category_id), highConfBps: l.ai.high_conf_bps }),
    text: async () => ({ question: text(l.question), rules: text(l.rules) }),
    l1Url: async () => {
      if (l.feed.tag !== 'Source') return undefined
      const f = l.feed.values[0]
      return buildUrl({ urlTemplate: text(f.url_template), urlParam: text(f.url_param), authRef: hex(f.auth_ref), finalPath: text(f.final_path), finalValue: text(f.final_value),
        valuePath: text(f.value_path), valueType: f.value_type, decimals: f.decimals, op: f.op, target: text(f.target), bufferSecs: f.buffer_secs,
        l1TimeoutSecs: f.l1_timeout_secs } satisfies FeedSpec)
    },
    allowList: async () => l.allow_list.map(text),
    activeTrustSetId: async () => (await read(oracle.config())).active_trust_set_id,
    categoryValidated: async (category, gate) => {
      const c = await read(oracle.category({ category_id: bytes(category) }))
      return Boolean(c?.validated) && hex(c!.gate_hash) === gate
    },
  }
  const now = (await ledger()).time, ends = windowEnd(mk, r)
  const wait = { env, sleep: async (ms: number) => { await sleep(ms) } }, timeoutMs = callTimeoutMs(ends - now)
  const result = await evaluatePanel(id, { chain, prompts: loadPrompts(), models: ai.models, maps: placeholderMaps(ai.models), takeSnapshot: (q) => takeSnapshot(q),
    scan: (s, p) => scanSnapshot(s, p, wait), askPanel: (models, call, items) => askPanel(models, call, items, { ...wait, timeoutMs }),
    pagesFor: () => pages.map((p) => p.replace('{ledger}', String(m.ledger))), snapshotDir: join(ROOT, 'artifacts/panel') }, view, phase)
  return { result, r, gate: mk.gate_hash }
}

/** What the log and the operator see of a run. */
export const summary = (x: Awaited<ReturnType<typeof judge>>) => ({ route: x.result.route, evidence: x.result.evidenceHash, flags: x.result.scan.flags, bps: x.result.calibratedBps,
  models: x.result.outcomes.map((o) => ({ model: o.model, label: o.label, confidence: o.confidence, ...(o.abstainReason ? { why: o.abstainReason, error: o.attempts.at(-1)?.error } : {}) })) })

const schedule = new Schedule(), final = new Set<string>()
export async function panel(m: Market) {
  if (final.has(m.hex)) return null
  const oracle = as('oracle', PAYER), id = { market_id: m.id }, r = await read(view('oracle').resolution(id))
  if (r.state === State.Final) final.add(m.hex)
  const early = r.state === State.EarlyCheck
  if (!early && r.state !== State.L2Pending) return null
  const now = (await ledger()).time
  if (now >= windowEnd(await read(oracle.market(id)), r)) return null
  if (!schedule.start(`${m.hex}:${r.state}:${r.early_round}:${r.attempts}:${r.l2_started_at}`, now)) return null

  const x = await judge(m, early ? Phase.EARLY : Phase.POST_T), { result } = x
  if (result.route === 'NotYet') return { did: 'panel says not yet', ...summary(x) }
  const uri = new TextEncoder().encode(result.evidenceURI)
  const p = { attempt: x.r.attempts, calibrated_bps: result.calibratedBps, deadline: (await ledger()).time + 600n, early_round: x.r.early_round, evidence_hash: bytes(result.evidenceHash),
    evidence_uri_hash: keccak_256(uri), flags: result.scan.flags, gate_hash: x.gate, labels: result.outcomes.map((o) => o.labelCode), market_id: m.id, phase: result.phase,
    trust_set_id: early ? (await read(oracle.config())).active_trust_set_id : x.r.trust_set_id }
  const value = oracle.spec.funcArgsToScVals('submit_panel_result', { p, uri, signature: new Uint8Array(64) })[0]!
  const signature = new Uint8Array(k.attestor.sign(oracleDigest(at('oracle'), 'panel', value)))
  const sent = await send(PAYER, () => oracle.submit_panel_result({ p, uri, signature }))
  return { did: 'panel result', tx: sent.hash, state: State[sent.value as State], ...summary(x) }
}

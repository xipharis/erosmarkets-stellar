// One panel run for one market:
//   1. check that the market pins these models, this prompt and this calibration
//   2. take a fresh snapshot of the evidence and keep it under its hash
//   3. scan it for prompt injection, ask the three models, calibrate their confidence
//   4. predict the route: a NOT_YET majority after the end time is not worth sending and is asked again later
// Reading the market, signing and sending belong to the caller (`stellar/clients/ops/jobs/panel.ts`).
import { canonicalBytes, evidenceHash, type Item, type Snapshot, type SnapshotRequest } from '../snapshotter/index.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Hex } from '../hex'
import { type CalibrationMap, type Candidate, calibrate, calibratorHash, candidate } from './calibration.ts'
import type { Scan } from './injection/index.ts'
import type { ModelOutcome } from './models/client.ts'
import { buildCall, type PinnedPrompt, promptFor } from './prompts/index.ts'
import { type ModelCall, modelIdHash } from './registry.ts'

export const RState = { None: 0, EarlyCheck: 1, EarlyReview: 2, L1Pending: 3, L2Pending: 4, Review: 5 } as const
export const Phase = { EARLY: 1, POST_T: 2 } as const
export const LABEL = { ABSTAIN: 0, YES: 1, NO: 2, INVALID: 3, NOT_YET: 4 } as const
export const RERUN_FIRST_SECS = 15n * 60n // then doubling

export type AIConfig = { modelIdHashes: readonly Hex[]; promptHash: Hex; calibratorHash: Hex; categoryId: Hex; highConfBps: number }
export type MarketView = {
  state: number
  attempts: number
  trustSetId: number
  l2StartedAt: bigint
  earlyStartedAt: bigint
  tau: bigint
  hasFeed: boolean
  gateHash: Hex
  l2DeadlineSecs: bigint
  earlyTtlSecs: bigint
}

export type PanelChain = {
  now(): Promise<bigint>
  market(id: Hex): Promise<MarketView>
  aiConfig(id: Hex): Promise<AIConfig>
  text(id: Hex): Promise<{ question: string; rules: string }>
  l1Url(id: Hex): Promise<string | undefined>
  allowList(id: Hex): Promise<string[]>
  activeTrustSetId(): Promise<number>
  categoryValidated(categoryId: Hex, gateHash: Hex): Promise<boolean>
}

export type Route = 'EarlyReview' | 'None' | 'Review' | 'AutoPropose' | 'NotYet'

export type RunResult = {
  id: Hex
  phase: number
  route: Route
  evidenceHash: Hex
  evidenceURI: string
  outcomes: ModelOutcome[]
  calibratedBps: number[]
  scan: Scan
}

/** `<evidenceHash>.panel.json`, for the committee console. Not hashed or signed. */
export type PanelRecord = {
  version: 1
  marketId: Hex
  phase: number
  evidenceHash: Hex
  evidenceURI: string
  outcomes: { model: string; label: string; labelCode: number; confidence: number | null; cited: number[]; rationale: string; abstainReason?: string }[]
  calibratedBps: number[]
  flags: number
  findings: Scan['findings']
  candidate: Candidate
}

export type RunnerDeps = {
  chain: PanelChain
  prompts: readonly PinnedPrompt[]
  /** A market's modelIdHashes pick three of these. */
  models: readonly string[]
  maps: readonly CalibrationMap[]
  takeSnapshot(req: SnapshotRequest): Promise<Snapshot>
  scan(snapshot: Snapshot, prompt: PinnedPrompt): Promise<Scan>
  askPanel(models: readonly string[], call: ModelCall, items: readonly Item[]): Promise<ModelOutcome[]>
  /** Extra evidence pages per market. */
  pagesFor?(id: Hex): string[]
  snapshotDir: string
}

export class RunnerConfigError extends Error {}

/** In modelIdHashes order; throws when one is not configured. */
export function pinnedModels(ai: AIConfig, models: readonly string[]): string[] {
  return ai.modelIdHashes.map((h) => {
    const m = models.find((x) => modelIdHash(x) === h.toLowerCase())
    if (!m) throw new RunnerConfigError(`modelIdHash ${h} is not one of the configured models`)
    return m
  })
}

const unanimousKnown = (labels: number[]) => labels[0] === labels[1] && labels[1] === labels[2] && [LABEL.YES, LABEL.NO, LABEL.INVALID].includes(labels[0] as 1 | 2 | 3)
const unanimousBinary = (labels: number[]) => labels[0] === labels[1] && labels[1] === labels[2] && (labels[0] === LABEL.YES || labels[0] === LABEL.NO)

/** The contract's expected route, used to decide whether to send. */
export function preRoute(phase: number, labels: number[], bps: number[], flags: number, ai: AIConfig, categoryValidated: boolean): Route {
  if (phase === Phase.EARLY) return flags !== 0 || (unanimousKnown(labels) && bps.every((b) => b >= ai.highConfBps)) ? 'EarlyReview' : 'None'
  if (labels.filter((l) => l === LABEL.NOT_YET).length >= 2) return 'NotYet'
  const couldAuto = flags === 0 && categoryValidated && unanimousBinary(labels) && bps.every((b) => b >= ai.highConfBps)
  return couldAuto ? 'AutoPropose' : 'Review'
}

export async function evaluatePanel(id: Hex, d: RunnerDeps, m: MarketView, phase: number): Promise<RunResult> {
  const c = d.chain
  const ai = await c.aiConfig(id)
  const models = pinnedModels(ai, d.models)
  const prompt = promptFor(d.prompts, ai.categoryId, ai.promptHash)
  const maps = models.map((model) => {
    const map = d.maps.find((x) => x.model === model)
    if (!map) throw new RunnerConfigError(`no calibration map for ${model}`)
    return map
  })
  if (calibratorHash(maps) !== ai.calibratorHash.toLowerCase()) throw new RunnerConfigError(`the market pins calibratorHash ${ai.calibratorHash}; these maps hash to ${calibratorHash(maps)}`)

  const snapshot = await d.takeSnapshot({ marketId: id, l1Url: m.hasFeed ? await c.l1Url(id) : undefined, allowList: await c.allowList(id), pages: d.pagesFor?.(id) ?? [] })
  const evHash = evidenceHash(snapshot)
  mkdirSync(d.snapshotDir, { recursive: true })
  writeFileSync(join(d.snapshotDir, `${evHash}.json`), canonicalBytes(snapshot))
  const uri = `eros-snapshot:${evHash}`

  const scan = await d.scan(snapshot, prompt)
  const outcomes = await d.askPanel(models, buildCall(prompt, { ...(await c.text(id)), tau: m.tau }, snapshot), snapshot.items)
  const bps = calibrate(outcomes, maps)
  const labels = outcomes.map((o) => o.labelCode)
  const record: PanelRecord = {
    version: 1,
    marketId: id,
    phase,
    evidenceHash: evHash,
    evidenceURI: uri,
    outcomes: outcomes.map((o) => ({ model: o.model, label: o.label, labelCode: o.labelCode, confidence: o.confidence, cited: o.cited, rationale: o.rationale, ...(o.abstainReason ? { abstainReason: o.abstainReason } : {}) })),
    calibratedBps: bps,
    flags: scan.flags,
    findings: scan.findings,
    candidate: candidate(outcomes, bps),
  }
  writeFileSync(join(d.snapshotDir, `${evHash}.panel.json`), JSON.stringify(record, null, 2) + '\n')
  const validated = phase === Phase.POST_T && (await c.categoryValidated(ai.categoryId, m.gateHash))
  const route = preRoute(phase, labels, bps, scan.flags, ai, validated)
  const base: RunResult = { id, phase, route, evidenceHash: evHash, evidenceURI: uri, outcomes, calibratedBps: bps, scan }
  return base
}

// The panel's policy with fake evidence and fake model answers: what it checks first, what it keeps, and the route it predicts.
import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Hex, keccak256, stringToBytes } from '../../src/hex'
import { calibratorHash, placeholderMaps } from '../../src/panel/calibration.ts'
import type { ModelOutcome } from '../../src/panel/models/client.ts'
import { loadPrompts } from '../../src/panel/prompts/index.ts'
import { modelIdHash } from '../../src/panel/registry.ts'
import { type AIConfig, evaluatePanel, type MarketView, Phase, preRoute, RState, type RunnerDeps } from '../../src/panel/runner.ts'
import { canonicalBytes, evidenceHash, type Item, type Snapshot } from '../../src/snapshotter/index.ts'

const MODELS = ['groq:openai/gpt-oss-120b@2026-10-03', 'nvidia:moonshotai/kimi-k3@2026-10-03', 'google:gemini-3.8-flash@2026-10-03']
const EXTRA = 'anthropic:claude-x@2026-01-01' // configured but not pinned by the market
const prompts = loadPrompts()
const sports = prompts.find((p) => p.category === 'sports')!
const ID = keccak256(stringToBytes('market-1')), GATE = keccak256(stringToBytes('gate')), NOW = 1_800_010_000n

const AI: AIConfig = {
  modelIdHashes: MODELS.map(modelIdHash),
  promptHash: sports.promptHash,
  calibratorHash: calibratorHash(placeholderMaps(MODELS)),
  categoryId: sports.categoryId,
  highConfBps: 9100,
}
const view = (over: Partial<MarketView> = {}): MarketView => ({
  state: RState.L2Pending, attempts: 1, trustSetId: 2, l2StartedAt: 1_800_009_000n, earlyStartedAt: 0n, tau: 1_800_001_800n,
  hasFeed: true, gateHash: GATE, l2DeadlineSecs: 7200n, earlyTtlSecs: 21_600n, ...over,
})
const item = (text: string): Item => ({
  url: 'https://api.example-sports.com/x', host: 'api.example-sports.com', allowListed: true, fetchedAt: Number(NOW), httpStatus: 200,
  contentType: 'application/json', sha256: '', bytesBase64: Buffer.from(text).toString('base64'), truncated: false,
})
const outcome = (model: string, label: ModelOutcome['label']): ModelOutcome => ({
  model, modelIdHash: modelIdHash(model), label, labelCode: { ABSTAIN: 0, YES: 1, NO: 2, INVALID: 3, NOT_YET: 4 }[label], confidence: 0.95, cited: [0], rationale: '', attempts: [],
})

let ai: AIConfig, validated: boolean, m: MarketView
let snapshots: Snapshot[], labels: ModelOutcome['label'][], flags: number, asked: { models: readonly string[]; user: string }[], deps: RunnerDeps

beforeEach(() => {
  ai = { ...AI }; validated = false; m = view()
  snapshots = []; labels = ['NO', 'NO', 'YES']; flags = 0; asked = []
  deps = {
    chain: {
      now: async () => NOW, market: async () => m, aiConfig: async () => ai, activeTrustSetId: async () => 3, categoryValidated: async () => validated,
      text: async () => ({ question: 'Will the home team score more than 2 goals?', rules: 'YES if the final home score is above 2; NO otherwise.' }),
      l1Url: async () => 'https://api.example-sports.com/v1/events/evt_1', allowList: async () => ['api.example-sports.com', 'stats.example-data.org'],
    },
    prompts, models: [EXTRA, ...MODELS], maps: placeholderMaps([...MODELS, EXTRA]),
    takeSnapshot: async (req) => {
      const s: Snapshot = { version: 1, marketId: req.marketId, takenAt: Number(NOW), allowList: req.allowList, items: [item(`{"run":${snapshots.length}}`)], omitted: [] }
      snapshots.push(s)
      return s
    },
    scan: async () => ({ flags, findings: [], scores: [] }),
    askPanel: async (models, call) => { asked.push({ models, user: call.user }); return models.map((x, i) => outcome(x, labels[i])) },
    snapshotDir: mkdtempSync(join(tmpdir(), 'snapshots-')),
  }
})
const after = () => evaluatePanel(ID as Hex, deps, m, Phase.POST_T)

describe('evaluatePanel', () => {
  test('asks the market’s own models with its prompt and keeps the evidence under its hash', async () => {
    const r = await after(), ev = evidenceHash(snapshots[0])
    expect(r).toMatchObject({ route: 'Review', phase: 2, evidenceHash: ev, evidenceURI: `eros-snapshot:${ev}`, calibratedBps: [4900, 4900, 4900] })
    expect(r.outcomes.map((o) => o.labelCode)).toEqual([2, 2, 1])
    // in the market's order, not the configured one
    expect(asked[0].models).toEqual(MODELS)
    expect(asked[0].user).toContain('Question: Will the home team score more than 2 goals?')
    expect(Buffer.compare(readFileSync(join(deps.snapshotDir, `${ev}.json`)), Buffer.from(canonicalBytes(snapshots[0])))).toBe(0)
    const rec = JSON.parse(readFileSync(join(deps.snapshotDir, `${ev}.panel.json`), 'utf8'))
    expect(rec).toMatchObject({ version: 1, marketId: ID, phase: 2, evidenceHash: ev, calibratedBps: [4900, 4900, 4900], flags: 0 })
    expect(rec.outcomes.map((o: { model: string; label: string }) => [o.model, o.label])).toEqual(MODELS.map((x, i) => [x, ['NO', 'NO', 'YES'][i]]))
    expect(rec.candidate.nEff).toBe(3)
  })

  test('before the end: mixed labels change nothing, a flagged snapshot goes to review', async () => {
    m = view({ state: RState.EarlyCheck, earlyStartedAt: 1_800_000_500n })
    expect((await evaluatePanel(ID, deps, m, Phase.EARLY)).route).toBe('None')
    flags = 1
    expect((await evaluatePanel(ID, deps, m, Phase.EARLY)).route).toBe('EarlyReview')
  })

  test('after the end: suspected injection blocks auto-propose even when all three agree', async () => {
    flags = 1; labels = ['YES', 'YES', 'YES']; validated = true
    const r = await after()
    expect(r.route).toBe('Review')
    expect(r.scan.flags).toBe(1)
  })

  test('two NOT_YET answers keep the market waiting', async () => {
    labels = ['NOT_YET', 'YES', 'NOT_YET']
    expect((await after()).route).toBe('NotYet')
  })

  test('auto-propose needs real calibration and a validated category', async () => {
    labels = ['YES', 'YES', 'YES']
    const real = MODELS.map((model) => ({ model, breakpoints: [[0, 0], [1, 1]] as [number, number][] }))
    deps.maps = real
    ai = { ...AI, calibratorHash: calibratorHash(real) }
    expect((await after()).route).toBe('Review')
    validated = true
    expect((await after()).route).toBe('AutoPropose')
  })

  test('a market pinned to another model, prompt or calibration is refused before any fetch or model call', async () => {
    for (const other of [
      { ...AI, modelIdHashes: [AI.modelIdHashes[0], AI.modelIdHashes[1], modelIdHash('openai:gpt-z@1')] },
      { ...AI, promptHash: keccak256(stringToBytes('prompt')) },
      { ...AI, calibratorHash: keccak256(stringToBytes('calibrator')) },
    ]) {
      ai = other
      await expect(after()).rejects.toThrow()
    }
    expect(snapshots).toEqual([])
    expect(asked).toEqual([])
  })
})

describe('preRoute', () => {
  test('early: three identical known labels each at or above highConfBps → EarlyReview', () => {
    expect(preRoute(1, [3, 3, 3], [9100, 9200, 9900], 0, AI, false)).toBe('EarlyReview')
    expect(preRoute(1, [1, 1, 1], [9100, 9099, 9900], 0, AI, false)).toBe('None')
    expect(preRoute(1, [4, 4, 4], [9900, 9900, 9900], 0, AI, false)).toBe('None') // NOT_YET is not known
    expect(preRoute(1, [1, 1, 1], [4900, 4900, 4900], 0, AI, false)).toBe('None') // the placeholder never reaches it
  })

  test('post-T: auto-propose only for a binary unanimous confident unflagged result in a validated category', () => {
    expect(preRoute(2, [1, 1, 1], [9500, 9500, 9500], 0, AI, true)).toBe('AutoPropose')
    expect(preRoute(2, [3, 3, 3], [9500, 9500, 9500], 0, AI, true)).toBe('Review') // INVALID is not auto-proposed
    expect(preRoute(2, [1, 1, 1], [9500, 9500, 9500], 1, AI, true)).toBe('Review')
    expect(preRoute(2, [1, 1, 1], [9500, 9500, 9500], 0, AI, false)).toBe('Review')
    expect(preRoute(2, [4, 4, 1], [0, 0, 0], 0, AI, true)).toBe('NotYet')
    expect(preRoute(2, [4, 1, 2], [0, 0, 0], 0, AI, true)).toBe('Review') // one NOT_YET is not a majority
  })
})

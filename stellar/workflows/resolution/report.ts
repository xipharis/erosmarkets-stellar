import { metadataSuffix } from './metadata'
// ST-06 simulation only. Inputs from the HTTP trigger never select a chain,
// receiver, URL, angle of comparison, vote, workflow or relayer key.
import { Address, Networks, StrKey, xdr } from '@stellar/stellar-sdk/base'
import { StellarReceiverContractExecutionStatus, StellarTxStatus } from '@chainlink/cre-sdk'
import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, toBytes, type Hex } from './hex'
import { z } from 'zod'
import { buildUrl, allowListed, type FeedSpec } from './feed/index'
import { specHash } from './feed/hash'

export const forwarder = 'CC5OVNNU32FQAWHDWIGFUWYRLMPVERESM52S4IYC3MMETI2YDX3N674X'
export const network = sha256(toBytes(Networks.TESTNET))
const h32 = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/)
  .transform((s) => s.toLowerCase() as Hex)
const sig = z
  .object({
    signer: h32,
    signature: z
      .string()
      .regex(/^0x[0-9a-fA-F]{128}$/)
      .transform((s) => s as Hex),
  })
  .strict()
export const configSchema = z
  .object({
    network: z.literal('stellar-testnet'),
    simulation: z.literal(true),
    receiver: z.string().refine((s) => StrKey.isValidContract(s)),
    httpTimeout: z.string().regex(/^(?:[1-9]|10)s$/),
    authSecrets: z.array(
      z.object({
        authRef: z.string().regex(/^0x[0-9a-f]{64}$/),
        secretId: z.string().min(1),
        header: z.string().regex(/^[a-zA-Z0-9-]+$/),
        prefix: z.string().regex(/^[^\r\n]*$/),
        host: z.string().min(1),
      }),
    ),
  })
  .strict()
export const inputSchema = z
  .object({
    marketId: h32,
    specHash: h32,
    requestedAt: z
      .string()
      .regex(/^[1-9][0-9]{0,19}$/)
      .refine((x) => BigInt(x) < 1n << 64n),
    requestCount: z.number().int().min(1).max(0xffffffff),
    signatures: z.array(sig).max(6).default([]),
  })
  .strict()
type Request = z.infer<typeof inputSchema>
const bytes = z.instanceof(Uint8Array)
const digest = bytes.refine((x) => x.length === 32)
const utf8 = bytes.transform((v) => new TextDecoder('utf-8', { fatal: true }).decode(v))
const number = z.number().int().nonnegative()
const source = z.object({
  url_template: utf8,
  url_param: utf8,
  auth_ref: digest,
  final_path: utf8,
  final_value: utf8,
  value_path: utf8,
  value_type: number,
  decimals: number,
  op: number,
  target: utf8,
  buffer_secs: number,
  l1_timeout_secs: number,
})
const market = z.object({
  spec_hash: digest,
  listing: z.object({
    market_id: digest,
    question: utf8,
    allow_list: z.array(utf8),
    feed: z.tuple([z.literal('Source'), source]),
  }),
})
export const resolutionSchema = z.object({
  market_id: digest,
  state: number,
  trust_set_id: number,
  last_request_at: z.bigint(),
  request_count: number,
  l1_observable_from: z.bigint(),
})
const trust = z.object({
  cfg: z.object({
    production: z.literal(false),
    workflow_ids: z.array(digest),
    reporters: z.array(digest),
    report_threshold: number.min(1).max(6),
  }),
  revoked_workflows: z.array(digest),
  revoked_reporters: z.array(digest),
})

export function readJob(
  req: Request,
  rawMarket: unknown,
  rawState: unknown,
  set: unknown,
  sender: unknown,
  suffix: unknown,
) {
  const m = market.parse(rawMarket),
    l = m.listing,
    r = resolutionSchema.parse(rawState),
    s = trust.parse(set)
  if (
    bytesToHex(digest.parse(suffix)) !== metadataSuffix ||
    sender !== forwarder ||
    !/\bDUMMY\b/i.test(l.question)
  )
    throw Error('Expected labelled testnet dummy and mock forwarder')
  if (
    bytesToHex(l.market_id) !== req.marketId ||
    bytesToHex(r.market_id) !== req.marketId ||
    bytesToHex(m.spec_hash) !== req.specHash
  )
    throw Error('Registry mismatch')
  if (
    r.state !== 3 ||
    r.request_count !== req.requestCount ||
    r.last_request_at !== BigInt(req.requestedAt) ||
    r.last_request_at < r.l1_observable_from
  )
    throw Error('Request no longer pending')
  const f = l.feed[1]
  const spec: FeedSpec = {
    urlTemplate: f.url_template,
    urlParam: f.url_param,
    authRef: bytesToHex(f.auth_ref),
    finalPath: f.final_path,
    finalValue: f.final_value,
    valuePath: f.value_path,
    valueType: f.value_type,
    decimals: f.decimals,
    op: f.op,
    target: f.target,
    bufferSecs: f.buffer_secs,
    l1TimeoutSecs: f.l1_timeout_secs,
  }
  const url = buildUrl(spec)
  if (specHash(spec) !== req.specHash || !allowListed(url, l.allow_list))
    throw Error('Feed hash or host mismatch')
  const live = (keys: Uint8Array[], revoked: Uint8Array[]) =>
    keys.filter((k) => !revoked.some((b) => bytesToHex(b) === bytesToHex(k)))
  const workflow = live(s.cfg.workflow_ids, s.revoked_workflows)[0]
  const allowed = live(s.cfg.reporters, s.revoked_reporters).map((k) => bytesToHex(k))
  if (!workflow || allowed.length < s.cfg.report_threshold)
    throw Error('Revoked workflow or unavailable signers')
  return {
    spec,
    url,
    workflow,
    suffix: digest.parse(suffix),
    set: r.trust_set_id,
    allowed,
    threshold: s.cfg.report_threshold,
  }
}
type Job = ReturnType<typeof readJob>
const val = xdr.ScVal
function map(fields: Record<string, xdr.ScVal>) {
  return val.scvMap(
    Object.keys(fields)
      .sort()
      .map((key) => new xdr.ScMapEntry({ key: val.scvSymbol(key), val: fields[key] })),
  )
}
export function encodeReport(
  receiver: string,
  req: Request,
  job: Pick<Job, 'workflow' | 'set'>,
  outcome: 1 | 2,
  valueHash: Hex,
) {
  const report = map({
    market_id: val.scvBytes(hexToBytes(req.marketId)),
    workflow_id: val.scvBytes(job.workflow),
    trust_set_id: val.scvU32(job.set),
    outcome: val.scvU32(outcome),
    observed_at: val.scvU64(BigInt(req.requestedAt)),
    value_hash: val.scvBytes(hexToBytes(h32.parse(valueHash))),
    spec_hash: val.scvBytes(hexToBytes(req.specHash)),
  })
  const domain = [val.scvBytes(network), Address.fromString(receiver).toScVal()]
  const body = val.scvVec([
    val.scvSymbol('eros_v1'),
    val.scvSymbol('report'),
    ...domain,
    val.scvBytes(report.toXDR()),
  ])
  return { report, domain, digest: sha256(body.toXDR()) }
}
export function authorize(
  r: ReturnType<typeof encodeReport>,
  job: Pick<Job, 'threshold' | 'allowed'>,
  signatures: Request['signatures'],
) {
  if (signatures.length < job.threshold) throw Error('Simulation authorization missing')
  let last = ''
  const sigs = signatures.map(({ signer, signature }) => {
    const key = hexToBytes(signer),
      signed = hexToBytes(signature)
    if (
      signer <= last ||
      !job.allowed.includes(signer) ||
      !ed25519.verify(signed, r.digest, key, { zip215: false })
    )
      throw Error('Invalid simulation signature')
    last = signer
    return map({ signer: val.scvBytes(key), signature: val.scvBytes(signed) })
  })
  return val.scvVec([val.scvU32(1), ...r.domain, r.report, val.scvVec(sigs)]).toXDR()
}
export function validDelivery(tx: number, receiver?: number) {
  return tx === StellarTxStatus.SUCCESS && receiver === StellarReceiverContractExecutionStatus.SUCCESS
}

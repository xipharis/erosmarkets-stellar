// Local synthetic data only. No import from the Javy entry point.
import { metadataSuffix } from './metadata'
import { Address, xdr, nativeToScVal } from '@stellar/stellar-sdk/base'
import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex, hexToBytes, keccak256, toBytes } from './hex'
import { specHash } from './feed/hash'
import { inputSchema, encodeReport, authorize, readJob, forwarder } from './report'
import { ZERO32 } from './feed/fetch'
import request from './request.dummy.json'
import config from './config.dummy.json'
const bytes = (n: number) => new Uint8Array(32).fill(n)
const signer = ed25519.getPublicKey(bytes(4))
const spec = {
  urlTemplate: 'https://example.org/{id}',
  urlParam: 'dummy',
  authRef: ZERO32,
  finalPath: 'status',
  finalValue: 'done',
  valuePath: 'result',
  valueType: 1,
  decimals: 0,
  op: 2,
  target: '2',
  bufferSecs: 900,
  l1TimeoutSecs: 21600,
}
const text = (s: string) => new TextEncoder().encode(s)
const req = inputSchema.parse({ ...request, specHash: specHash(spec) })
const market_id = hexToBytes(req.marketId)
const market = {
  spec_hash: hexToBytes(req.specHash),
  listing: {
    market_id,
    question: text('[DUMMY] Local rehearsal'),
    allow_list: [text('example.org')],
    feed: [
      'Source',
      {
        url_template: text(spec.urlTemplate),
        url_param: text(spec.urlParam),
        auth_ref: bytes(0),
        final_path: text('status'),
        final_value: text('done'),
        value_path: text('result'),
        value_type: 1,
        decimals: 0,
        op: 2,
        target: text('2'),
        buffer_secs: 900,
        l1_timeout_secs: 21600,
      },
    ],
  },
}
const resolution = {
  market_id,
  state: 3,
  trust_set_id: 2,
  last_request_at: BigInt(req.requestedAt),
  request_count: 1,
  l1_observable_from: BigInt(req.requestedAt),
}
const trust_set = {
  cfg: { production: false, workflow_ids: [bytes(10)], reporters: [signer], report_threshold: 1 },
  revoked_workflows: [],
  revoked_reporters: [],
}
const job = () => readJob(req, market, resolution, trust_set, forwarder, hexToBytes(metadataSuffix))!
const value = keccak256(toBytes('3'))
// Contract maps, symbols, u64 timestamps, a tagged source and an address.
const wire = (v: any): xdr.ScVal => {
  if (typeof v === 'bigint') return xdr.ScVal.scvU64(v)
  if (typeof v === 'number') return xdr.ScVal.scvU32(v)
  if (typeof v === 'string') return v === forwarder ? Address.fromString(v).toScVal() : xdr.ScVal.scvSymbol(v)
  if (Array.isArray(v)) return xdr.ScVal.scvVec(v.map(wire))
  if (typeof v === 'object' && !(v instanceof Uint8Array))
    return xdr.ScVal.scvMap(
      Object.keys(v)
        .sort()
        .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: wire(v[k]) })),
    )
  return nativeToScVal(v)
}

export const fixture = () => {
  const data: Record<string, unknown> = {
    resolution,
    market,
    trust_set,
    cre_forwarder: forwarder,
    cre_metadata_suffix: hexToBytes(metadataSuffix),
  }
  const report = encodeReport(config.receiver, req, job(), 1, value)
  const signatures = [
    { signer: bytesToHex(signer), signature: bytesToHex(ed25519.sign(report.digest, bytes(4))) },
  ]
  const body = authorize(report, job(), signatures)
  const raw = Buffer.concat([new Uint8Array(45).fill(1), job().workflow, job().suffix, body])
  return { input: { ...req, signatures }, data, raw, body }
}
export { bytes, signer, text, req, market, resolution, trust_set, job, value, wire }

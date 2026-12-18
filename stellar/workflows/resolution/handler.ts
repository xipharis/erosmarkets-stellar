import { base64Decode } from '@bufbuild/protobuf/wire'
// ST-06. Local CRE simulation for labelled dummy markets on Stellar testnet only.
import {
  bytesToBase64,
  consensusIdenticalAggregation,
  cre,
  getNetwork,
  StellarClient,
  text,
  type HTTPPayload,
  type HTTPSendRequester,
  type Runtime,
} from '@chainlink/cre-sdk'
import { scValToNative, xdr } from '@stellar/stellar-sdk/base'
import { bytesToHex, hexToBytes, keccak256, toBytes, type Hex } from './hex'
import { type z } from 'zod'
import { hostOf } from './feed/index'
import { sportsCompanionUrl } from './feed/sports'
import { nodeFetch, ZERO32 } from './feed/fetch'
import {
  authorize,
  configSchema,
  encodeReport,
  inputSchema,
  network,
  readJob,
  resolutionSchema,
  validDelivery,
} from './report'

export type Config = z.infer<typeof configSchema>
type HTTPResponse = ReturnType<ReturnType<HTTPSendRequester['sendRequest']>['result']>
const fetchAndEvaluate = nodeFetch<HTTPResponse>({
  text: (response) => text(response),
  hashLexeme: (lexeme) => keccak256(toBytes(lexeme)),
})

export function onStellarResolutionRequested(runtime: Runtime<Config>, payload: HTTPPayload): string {
  const request = inputSchema.parse(JSON.parse(new TextDecoder().decode(payload.input)))
  const cfg = runtime.config
  const chain = getNetwork({ chainFamily: 'stellar', chainSelectorName: cfg.network, isTestnet: true })
  if (!chain || chain.chainId.replace(/^0x/, '') !== bytesToHex(network).slice(2))
    throw Error('Wrong testnet selector')
  const client = new StellarClient(chain.chainSelector.selector)
  const id = request.marketId
  const read = (name: string, set?: number) => {
    const arg = set === undefined ? { bytesVal: bytesToBase64(hexToBytes(id)) } : { u32: set }
    const r = client.readContract(runtime, { contractId: cfg.receiver, function: name, args: [arg] }).result()
    if (r.error || !r.result) throw Error('Failed registry read ' + name)
    return scValToNative(xdr.ScVal.fromXDR(base64Decode(r.result)))
  }
  const state = resolutionSchema.parse(read('resolution'))
  if (bytesToHex(state.market_id) !== id) throw Error('Wrong market')
  if (
    state.state !== 3 ||
    state.request_count !== request.requestCount ||
    state.last_request_at !== BigInt(request.requestedAt)
  )
    return 'skip:' + id + ':REQUEST_NO_LONGER_PENDING'
  const set = state.trust_set_id
  const job = readJob(
    request,
    read('market'),
    state,
    read('trust_set', set),
    read('cre_forwarder', set),
    read('cre_metadata_suffix', set),
  )
  let header = '',
    value = ''
  if (job.spec.authRef !== ZERO32) {
    const entry = cfg.authSecrets.find((a) => a.authRef === job.spec.authRef && a.host === hostOf(job.url))
    const other = sportsCompanionUrl(job.spec)
    if (!entry || (other && hostOf(other) !== entry.host)) throw Error('Unapproved credential or host')
    header = entry.header
    value = entry.prefix + runtime.getSecret({ id: entry.secretId }).result().value
  }
  let agreed: string
  try {
    agreed = new cre.capabilities.HTTPClient()
      .sendRequest(
        runtime,
        fetchAndEvaluate,
        consensusIdenticalAggregation<string>(),
      )(job.spec, job.url, cfg.httpTimeout, header, value)
      .result()
  } catch {
    return 'noconsensus:' + id
  }
  const [status, hash, code] = agreed.split('|')
  if (status !== 'YES' && status !== 'NO') return ['nowrite', id, status, code].join(':')
  const envelope = encodeReport(cfg.receiver, request, job, status === 'YES' ? 1 : 2, hash as Hex)
  // The first pass returns a digest for independent simulation attestors. No keys here.
  if (!request.signatures.length) return ['digest', id, status, hash, bytesToHex(envelope.digest)].join(':')
  const encoded = authorize(envelope, job, request.signatures)
  const report = runtime
    .report({
      encodedPayload: bytesToBase64(encoded),
      encoderName: 'stellar',
      signingAlgo: 'ed25519',
      hashingAlgo: 'keccak256',
    })
    .result()
  const raw = report.rawReport()
  if (
    raw[0] !== 1 ||
    bytesToHex(raw.slice(45, 77)) !== bytesToHex(job.workflow) ||
    bytesToHex(raw.slice(77, 109)) !== bytesToHex(job.suffix) ||
    bytesToHex(raw.slice(109)) !== bytesToHex(encoded)
  )
    throw Error('Unexpected CRE report or metadata')
  const result = client.writeReport(runtime, { contractId: cfg.receiver, report }).result()
  return [
    validDelivery(result.txStatus, result.receiverContractExecutionStatus)
      ? 'simulated'
      : 'simulation_failed',
    id,
    status,
  ].join(':')
}

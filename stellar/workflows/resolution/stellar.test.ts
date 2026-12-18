import { metadataSuffix } from './metadata'
import { expect, test } from 'bun:test'
import { Address, Networks, StrKey, hash, scValToNative, xdr } from '@stellar/stellar-sdk/base'
import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex, hexToBytes } from './hex'
import { oracleDigest } from '../../clients/src/signing'
import {
  inputSchema,
  encodeReport,
  authorize,
  readJob,
  configSchema,
  validDelivery,
  forwarder,
} from './report'
import config from './config.dummy.json'

import { bytes, signer, text, req, market, resolution, trust_set, job, value, wire } from './fixture'
test('testnet only, typed trigger, pending request, feed digest and host must match', () => {
  expect(configSchema.parse(config).simulation).toBe(true)
  for (const change of [{ network: 'other' }, { simulation: false }, { receiver: 'bad' }])
    expect(() => configSchema.parse({ ...config, ...change })).toThrow()
  for (const change of [
    { requestCount: 0 },
    { requestedAt: '18446744073709551616' },
    { requestedAt: '-1' },
    { marketId: '01' },
  ])
    expect(() => inputSchema.parse({ ...req, ...change })).toThrow()
  expect(job().url).toBe('https://example.org/dummy')
  for (const change of [{ state: 4 }, { request_count: 2 }, { last_request_at: 1n }, { market_id: bytes(0) }])
    expect(() =>
      readJob(req, market, { ...resolution, ...change }, trust_set, forwarder, hexToBytes(metadataSuffix)),
    ).toThrow()
  for (const change of [
    { allow_list: [text('elsewhere.org')] },
    { question: text('unlabelled') },
    { feed: ['None'] },
    { market_id: bytes(1) },
  ])
    expect(() =>
      readJob(
        req,
        { ...market, listing: { ...market.listing, ...change } },
        resolution,
        trust_set,
        forwarder,
        hexToBytes(metadataSuffix),
      ),
    ).toThrow()
  for (const change of [{ revoked_workflows: [bytes(10)] }, { cfg: { ...trust_set.cfg, production: true } }])
    expect(() =>
      readJob(
        req,
        market,
        resolution,
        change.cfg ? change : { ...trust_set, ...change },
        forwarder,
        hexToBytes(metadataSuffix),
      ),
    ).toThrow()
  expect(() =>
    readJob(req, market, resolution, trust_set, config.receiver, hexToBytes(metadataSuffix)),
  ).toThrow()
  expect(() =>
    readJob(
      { ...req, specHash: bytesToHex(bytes(0)) },
      market,
      resolution,
      trust_set,
      forwarder,
      hexToBytes(metadataSuffix),
    ),
  ).toThrow()
})
test('independent digest, typed XDR envelope, allowed simulation signer, no stale attestation', () => {
  const r = encodeReport(config.receiver, req, job(), 1, value)
  expect(bytesToHex(r.digest)).toEqual(bytesToHex(oracleDigest(config.receiver, 'report', r.report)))
  const signed = { signer: bytesToHex(signer), signature: bytesToHex(ed25519.sign(r.digest, bytes(4))) }
  const raw = authorize(r, job(), [signed])
  const [version, network, receiver, report, signatures] = scValToNative(xdr.ScVal.fromXDR(raw))
  expect(version).toBe(1)
  expect(bytesToHex(network)).toBe(bytesToHex(hash(text(Networks.TESTNET))))
  expect(receiver).toBe(config.receiver)
  expect(report.observed_at).toBe(BigInt(req.requestedAt))
  expect(report.trust_set_id).toBe(2)
  expect(bytesToHex(report.value_hash)).toBe(value)
  expect(bytesToHex(report.spec_hash)).toBe(req.specHash)
  expect(bytesToHex(signatures[0].signer)).toBe(signed.signer)
  for (const bad of [[], [signed, signed], [{ ...signed, signer: bytesToHex(bytes(9)) }]])
    expect(() => authorize(r, job(), bad)).toThrow()
  for (const other of [
    encodeReport(config.receiver, req, job(), 2, value),
    encodeReport(StrKey.encodeContract(bytes(9)), req, job(), 1, value),
  ])
    expect(() => authorize(other, job(), [signed])).toThrow()
  expect(Address.fromString(config.receiver).toString()).toBe(config.receiver)
})
test('forwarder transaction success alone cannot prove the receiver accepted it', () => {
  expect(validDelivery(2, 0)).toBe(true)
  for (const status of [undefined, 1]) expect(validDelivery(2, status)).toBe(false)
  expect(validDelivery(1, 0)).toBe(false)
})

import { HttpActionsMock, newTestRuntime, StellarMock, test as runtimeTest } from '@chainlink/cre-sdk/test'
import { Report, type HTTPPayload } from '@chainlink/cre-sdk'
import { onStellarResolutionRequested } from './handler'

runtimeTest(
  'CRE Stellar handler reads the pending dummy, requires a final value and checks the receiver result',
  () => {
    const runtime = newTestRuntime(null, {}, configSchema.parse(config))
    const chain = StellarMock.testInstance(4894814558906953166n)
    const http = HttpActionsMock.testInstance()
    const call = (extra: object = {}) =>
      onStellarResolutionRequested(runtime, {
        input: text(JSON.stringify({ ...req, ...extra })),
      } as HTTPPayload)
    const records: Record<string, unknown> = {
      resolution: { ...resolution, state: 0 },
      market,
      trust_set,
      cre_forwarder: forwarder,
      cre_metadata_suffix: hexToBytes(metadataSuffix),
    }
    chain.readContract = (arg) => {
      expect(arg.contractId).toBe(config.receiver)
      return { result: wire(records[arg.function]).toXDR('base64') }
    }
    expect(call()).toContain('REQUEST_NO_LONGER_PENDING')
    records.resolution = resolution
    let status = 'waiting'
    http.sendRequest = (r) => {
      expect(r.url).toBe(job().url)
      return { statusCode: 200, body: Buffer.from(JSON.stringify({ status, result: 3 })).toString('base64') }
    }
    expect(call()).toContain('NOT_READY')
    status = 'done'
    const report = encodeReport(config.receiver, req, job(), 1, value)
    expect(call()).toBe(['digest', req.marketId, 'YES', value, bytesToHex(report.digest)].join(':'))
    const signatures = [
      { signer: bytesToHex(signer), signature: bytesToHex(ed25519.sign(report.digest, bytes(4))) },
    ]
    // The SDK default dummy header is a counter from 0 to 108. Reject it.
    expect(() => call({ signatures })).toThrow('Unexpected CRE report')
    const raw = Buffer.concat([
      new Uint8Array(45).fill(1),
      job().workflow,
      job().suffix,
      authorize(report, job(), signatures),
    ])
    runtime.report = (input: any) => {
      expect(input.encoderName).toBe('stellar')
      expect(input.encodedPayload).toBe(raw.subarray(109).toString('base64'))
      return { result: () => new Report({ rawReport: raw.toString('base64') }) }
    }
    let delivered = false
    chain.writeReport = (arg) => {
      expect(arg.contractId).toBe(config.receiver)
      expect(arg.report?.rawReport).toEqual(Uint8Array.from(raw))
      return {
        txStatus: 'TX_STATUS_SUCCESS',
        receiverContractExecutionStatus: delivered
          ? 'RECEIVER_CONTRACT_EXECUTION_STATUS_SUCCESS'
          : 'RECEIVER_CONTRACT_EXECUTION_STATUS_REVERTED',
      }
    }
    expect(call({ signatures })).toBe('simulation_failed:' + req.marketId + ':YES')
    delivered = true
    expect(call({ signatures })).toBe('simulated:' + req.marketId + ':YES')
  },
)

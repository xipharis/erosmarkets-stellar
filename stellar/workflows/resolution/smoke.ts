// Local WASI tests for the compiled Javy guest. All capabilities are mocked.
// No network calls, secrets, broadcasts or registered workflow metadata.
import { WASI } from 'node:wasi'
import assert from 'node:assert/strict'
import { create, fromBinary, toBinary } from '@bufbuild/protobuf'
import { anyPack, anyUnpack } from '@bufbuild/protobuf/wkt'
import { fixture, wire } from './fixture'
import {
  SDK_PB as sdk,
  VALUES_PB as values,
  HTTP_CLIENT_PB as web,
  HTTP_TRIGGER_PB as http,
} from '@chainlink/cre-sdk/pb'
// The Stellar alpha package omits Stellar from its public /pb barrel.
import {
  WriteReportRequestSchema,
  WriteReportReplySchema,
  ReadContractRequestSchema,
  ReadContractResponseSchema,
} from './node_modules/@chainlink/cre-sdk/dist/generated/capabilities/blockchain/stellar/v1alpha/client_pb'
import config from './config.dummy.json'
import request from './request.dummy.json'

export function run(wasm: Uint8Array, resolution?: string) {
  const live = resolution !== undefined
  const sample = fixture()
  const input = live ? request : sample.input
  const msg = create(sdk.ExecuteRequestSchema, {
    config: Buffer.from(JSON.stringify(config)),
    maxResponseSize: 1048576n,
    request: {
      case: 'trigger',
      value: {
        id: 0n,
        payload: anyPack(
          http.PayloadSchema,
          create(http.PayloadSchema, { input: Buffer.from(JSON.stringify(input)) }),
        ),
      },
    },
  })
  const wasi = new WASI({
    version: 'preview1',
    args: ['workflow', Buffer.from(toBinary(sdk.ExecuteRequestSchema, msg)).toString('base64')],
    returnOnExit: true,
  })
  const mod = new WebAssembly.Module(Uint8Array.from(wasm))
  let guest: WebAssembly.Instance
  let result: unknown, reply: Uint8Array | undefined
  let reads = 0
  const memory = (ptr: number, len: number) =>
    new Uint8Array((guest.exports.memory as WebAssembly.Memory).buffer, ptr, len)
  const deny = () => {
    throw Error('unexpected capability')
  }
  guest = new WebAssembly.Instance(mod, {
    ...wasi.getImportObject(),
    env: {
      get_secrets: deny,
      await_secrets: deny,
      switch_modes: () => {},
      log: (p: number, n: number) => console.error(Buffer.from(memory(p, n)).toString()),
      emit_metric: () => 0,
      version_v2_typescript: () => {},
      random_seed: () => 0n,
      now: () => 0,
      call_capability: (p: number, n: number) => {
        const req = fromBinary(sdk.CapabilityRequestSchema, memory(p, n))
        const selector = 'stellar:ChainSelector:4894814558906953166@1.0.0'
        const payload = (() => {
          if (req.method === 'ReadContract') {
            assert.equal(req.id, selector)
            const call = anyUnpack(req.payload!, ReadContractRequestSchema)!
            assert.equal(call.contractId, config.receiver)
            assert.equal(call.args.length, 1)
            const arg = call.args[0].value
            if (['market', 'resolution'].includes(call.function)) {
              assert.equal(arg.case, 'bytesVal')
              assert.equal(Buffer.from(arg.value).toString('hex'), request.marketId.slice(2))
            } else {
              assert.equal(arg.case, 'u32')
              assert.equal(arg.value, 2)
            }
            reads++
            if (live) assert.equal(call.function, 'resolution')
            const result = resolution ?? wire(sample.data[call.function]).toXDR('base64')
            return anyPack(ReadContractResponseSchema, create(ReadContractResponseSchema, { result }))
          }
          assert(!live)
          if (req.method === 'SendRequest') {
            const call = anyUnpack(req.payload!, web.RequestSchema)!
            assert.equal(call.url, 'https://example.org/dummy')
            return anyPack(
              web.ResponseSchema,
              create(web.ResponseSchema, {
                statusCode: 200,
                body: Buffer.from('{"status":"done","result":3}'),
              }),
            )
          }
          if (req.method === 'Simple') {
            const obs = anyUnpack(req.payload!, sdk.SimpleConsensusInputsSchema)!.observation
            assert.equal(obs.case, 'value')
            return anyPack(values.ValueSchema, obs.value)
          }
          if (req.method === 'Report') {
            const report = anyUnpack(req.payload!, sdk.ReportRequestSchema)!
            assert.deepEqual(Buffer.from(report.encodedPayload), Buffer.from(sample.body))
            return anyPack(
              sdk.ReportResponseSchema,
              create(sdk.ReportResponseSchema, { rawReport: sample.raw }),
            )
          }
          assert.equal(req.method, 'WriteReport')
          assert.equal(req.id, selector)
          const call = anyUnpack(req.payload!, WriteReportRequestSchema)!
          assert.equal(call.contractId, config.receiver)
          assert.deepEqual(Buffer.from(call.report!.rawReport), sample.raw)
          return anyPack(
            WriteReportReplySchema,
            create(WriteReportReplySchema, { txStatus: 2, receiverContractExecutionStatus: 0 }),
          )
        })()
        reply = toBinary(
          sdk.AwaitCapabilitiesResponseSchema,
          create(sdk.AwaitCapabilitiesResponseSchema, {
            responses: { [req.callbackId]: { response: { case: 'payload', value: payload } } },
          }),
        )
        return 0n
      },
      await_capabilities: (_: number, __: number, p: number, max: number) => {
        assert(reply && reply.length <= max)
        memory(p, reply.length).set(reply)
        return BigInt(reply.length)
      },
      send_response: (p: number, n: number) => {
        const r = fromBinary(sdk.ExecutionResultSchema, memory(p, n)).result
        if (r.case === 'error') throw Error('read count ' + reads + ' ' + r.value)
        assert.equal(r.case, 'value')
        result = r.value.value.value
        return 0
      },
    },
  })
  assert.equal(wasi.start(guest), 0)
  if (!result) (guest.exports.main as () => void)()
  assert.equal(reads, live ? 1 : 5)
  assert.equal(
    result,
    live
      ? 'skip:' + request.marketId + ':REQUEST_NO_LONGER_PENDING'
      : 'simulated:' + request.marketId + ':YES',
  )
  console.log(result)
}

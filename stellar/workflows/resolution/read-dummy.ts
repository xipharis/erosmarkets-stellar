// Read only. Produce an XDR response for the local Wasm smoke test. No seed or submit.
import {
  Account,
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  scValToNative,
  rpc,
  xdr,
} from '@stellar/stellar-sdk'
import { hexToBytes, bytesToHex } from './hex'
import { configSchema, forwarder, inputSchema, resolutionSchema } from './report'
import config from './config.dummy.json'
import request from './request.dummy.json'
const server = new rpc.Server('https://soroban-testnet.stellar.org', { timeout: 15000 })
if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw Error('Network mismatch')
const { receiver } = configSchema.parse(config)
const req = inputSchema.parse(request)
const query = async (address: string, name: string, ...args: xdr.ScVal[]) => {
  const tx = new TransactionBuilder(new Account(Address.account(new Uint8Array(32)).toString(), '0'), {
    networkPassphrase: Networks.TESTNET,
    fee: '100',
  })
    .addOperation(new Contract(address).call(name, ...args))
    .setTimeout(60)
    .build()
  const result = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(result) || !result.result)
    throw Error('Testnet simulation failed for ' + name)
  return result.result.retval
}
const mid = xdr.ScVal.scvBytes(hexToBytes(req.marketId))
const [version, market, state] = await Promise.all([
  query(forwarder, 'type_and_version'),
  query(receiver, 'market', mid),
  query(receiver, 'resolution', mid),
])
const m = scValToNative(market),
  r = resolutionSchema.parse(scValToNative(state))
if (
  scValToNative(version) !== 'MockForwarder 1.0.0' ||
  bytesToHex(r.market_id) !== req.marketId ||
  bytesToHex(m.spec_hash) !== req.specHash ||
  !/\bDUMMY\b/i.test(new TextDecoder().decode(m.listing.question))
)
  throw Error('Unexpected testnet dummy or forwarder')
console.error(
  'Read-only Stellar testnet',
  (await server.getLatestLedger()).sequence,
  scValToNative(version),
  'state',
  r.state,
)
console.log(state.toXDR('base64'))

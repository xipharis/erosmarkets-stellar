// Encode the exact client operations for the Rust local-host integration test.
// All values are temporary dummy addresses. No RPC, signing or submission.
import {
  AXIS_TESTNET as axis,
  axisTrade,
  axisPair,
  axisOrderId,
  axisCancel,
  axisRevoke,
  axisSubsidize,
} from '../../../clients/src/axis.ts'

const [token, yes, no, target, a, b] = process.argv.slice(2)
const vault = { yes, no, target, scheduled_t: 10000n, resolved: false }
const pair = (side) => axisPair(axis, { token, scale: 10n }, vault, side)
const y = pair('yes'),
  n = pair('no')
const order = {
  trader: a,
  buy: false,
  kind: 'limit',
  lots: 1000n,
  tick: 540,
  nonce: 1n,
  now: 500n,
  approveUntil: 500,
}
const offer = axisOrderId(a, 1n)
const bid = axisOrderId(b, 2n)
const calls = [
  axisSubsidize(y, a, 9000n),
  axisSubsidize(n, a, 9000n),
  axisTrade(y, order),
  axisTrade(y, { ...order, trader: b, buy: true, kind: 'fok', lots: 500n, orders: [offer] }),
  axisCancel(axis, a, [offer]),
  axisRevoke(y, a, false),
  axisTrade(n, { ...order, trader: b, buy: true, tick: 500, nonce: 2n }),
  axisTrade(n, { ...order, kind: 'fok', tick: 500, orders: [bid] }),
  axisTrade(y, { ...order, lots: 500n, nonce: 3n }),
  axisTrade(y, { ...order, trader: b, buy: true, kind: 'fok', lots: 500n, orders: [axisOrderId(a, 3n)] }),
]
for (const call of calls) {
  const invocation = call.operation.body.invokeHostFunctionOp.hostFunction.invokeContract
  console.log(invocation.functionName.toString(), ...invocation.args.map((arg) => arg.toXDR('hex')))
}

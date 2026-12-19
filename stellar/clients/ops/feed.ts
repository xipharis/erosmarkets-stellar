// Layer 1 reads the listed public feed with the evaluator the Chainlink workflow uses.
import { buildUrl, evaluateResponse, hostOf, type FeedSpec as Spec } from '../../../oracle/src/feedspec/index.ts'
import type { FeedSpec } from '../src/gen/eros_oracle/types.ts'

const text = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b)

export async function evaluateFeed(f: FeedSpec): Promise<{ outcome: 1 | 2 | 0; lexeme: string; code: string }> {
  const spec: Spec = { urlTemplate: text(f.url_template), urlParam: text(f.url_param), authRef: `0x${Buffer.from(f.auth_ref).toString('hex')}`, finalPath: text(f.final_path),
    finalValue: text(f.final_value), valuePath: text(f.value_path), valueType: f.value_type, decimals: f.decimals, op: f.op, target: text(f.target),
    bufferSecs: f.buffer_secs, l1TimeoutSecs: f.l1_timeout_secs }
  const url = buildUrl(spec)
  hostOf(url)
  const r = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10_000) })
  const body = new Uint8Array(await r.arrayBuffer())
  const e = evaluateResponse(spec, r.status, text(body), body.length)
  return { outcome: e.status === 'YES' ? 1 : e.status === 'NO' ? 2 : 0, lexeme: e.valueLexeme, code: e.code || e.status }
}

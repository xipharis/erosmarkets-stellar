// Decode what the contracts emit. The engine packs every event of one call into a single byte string (a full sweep
// would not fit the network's event limit otherwise); its layout is `engine-events.json`, generated from the Rust enum.
import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk'
import schema from './engine-events.json' with { type: 'json' }

export interface EngineEvent { name: string; args: Record<string, bigint | number | boolean | string> }

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const SIZES: Record<string, number> = { u8: 1, bool: 1, CancelReason: 1, RejectCode: 1, u16: 2, u32: 4, u64: 8, u128: 16, i128: 16, Addr: 32, '[u8; 32]': 32 }

/** Every event of one batch, in the order the engine raised them. Bytes it does not understand throw. */
export function decodeEngineEvents(bytes: Uint8Array): EngineEvent[] {
  const out: EngineEvent[] = []
  let at = 0
  const take = (n: number) => {
    if (at + n > bytes.length) throw new Error('Engine event batch is cut short')
    return bytes.subarray(at, at += n)
  }
  const uint = (b: Uint8Array) => b.reduceRight((v, x) => v << 8n | BigInt(x), 0n)
  while (at < bytes.length) {
    const event = schema[take(1)[0]!]
    if (!event) throw new Error('Unknown engine event')
    const args: EngineEvent['args'] = {}
    for (const [name, type] of event.fields as [string, string][]) {
      if (type === 'U256' || type === 'I256') {
        // Shortest little-endian form after a length byte; a signed value keeps its sign bit.
        const n = take(1)[0]!
        if (n > 32) throw new Error('Engine event integer is too long')
        const v = uint(take(n))
        args[name] = type === 'I256' && n > 0 ? BigInt.asIntN(8 * n, v) : v
        continue
      }
      const size = SIZES[type]
      if (!size) throw new Error(`Unknown engine event type ${type}`)
      const b = take(size)
      args[name] = type === 'Addr' || type === '[u8; 32]' ? hex(b) : type === 'bool' ? b[0] !== 0
        : type === 'u64' || type === 'u128' ? uint(b) : type === 'i128' ? BigInt.asIntN(128, uint(b)) : Number(uint(b))
    }
    out.push({ name: event.name, args })
  }
  return out
}

/** The market and events of one vault event, or undefined when it is not an engine batch. */
export function engineBatch(topics: readonly xdr.ScVal[], data: xdr.ScVal): { marketId: string; events: EngineEvent[] } | undefined {
  if (topics.length !== 2 || scValToNative(topics[0]!) !== 'engine') return undefined
  return { marketId: hex(scValToNative(topics[1]!) as Uint8Array), events: decodeEngineEvents((scValToNative(data) as { events: Uint8Array }).events) }
}

/** The engine writes an account as its raw 32-byte key. */
export const ownerKey = (address: string) => hex(StrKey.isValidContract(address) ? StrKey.decodeContract(address) : StrKey.decodeEd25519PublicKey(address))

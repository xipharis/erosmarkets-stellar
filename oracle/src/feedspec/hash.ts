import { bytesToHex } from '@noble/hashes/utils.js'
import { keccak256, stringToBytes, type Hex } from '../hex'
import type { FeedSpec } from './index'

function word(value: number, bits: 8 | 32 = 32): string {
  if (!Number.isInteger(value) || value < 0 || value >= 2 ** bits) throw new RangeError(`Expected uint${bits}`)
  return value.toString(16).padStart(64, '0')
}

/** abi.encode(spec) for the registry's single dynamic tuple. Offsets are in
 * bytes relative to the start of the tuple, after the outer offset word. */
export function encodeFeedSpec(spec: FeedSpec): Hex {
  if (!/^0x[\da-fA-F]{64}$/.test(spec.authRef)) throw new Error('Expected 32-byte authRef')
  let tail = ''
  function text(value: string): string {
    const offset = 12 * 32 + tail.length / 2
    const bytes = stringToBytes(value)
    tail += word(bytes.length) + bytesToHex(bytes).padEnd(Math.ceil(bytes.length / 32) * 64, '0')
    return word(offset)
  }
  const head = [
    text(spec.urlTemplate), text(spec.urlParam), spec.authRef.slice(2),
    text(spec.finalPath), text(spec.finalValue), text(spec.valuePath),
    word(spec.valueType, 8), word(spec.decimals, 8), word(spec.op, 8),
    text(spec.target), word(spec.bufferSecs), word(spec.l1TimeoutSecs),
  ]
  return `0x${word(32)}${head.join('')}${tail}`
}

export const specHash = (spec: FeedSpec): Hex => keccak256(encodeFeedSpec(spec))

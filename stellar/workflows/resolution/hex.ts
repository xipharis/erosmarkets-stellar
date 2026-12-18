import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex as toDigits, hexToBytes as fromDigits, utf8ToBytes } from '@noble/hashes/utils.js'

export type Hex = `0x${string}`
export { utf8ToBytes as stringToBytes }

export const bytesToHex = (bytes: Uint8Array): Hex => `0x${toDigits(bytes)}`

export function hexToBytes(value: Hex): Uint8Array {
  const digits = value.slice(2)
  return fromDigits(digits.length % 2 ? '0' + digits : digits)
}

// Prefixed hex becomes its bytes; any other text becomes UTF-8.
export const toBytes = (value: string): Uint8Array =>
  /^0x[0-9a-fA-F]*$/.test(value) ? hexToBytes(value as Hex) : utf8ToBytes(value)

export const keccak256 = (value: Uint8Array | Hex): Hex =>
  bytesToHex(keccak_256(typeof value === 'string' ? hexToBytes(value) : value))

import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'

export type Hex = `0x${string}`
export { utf8ToBytes as stringToBytes }

export function toBytes(value: string): Uint8Array {
  if (!/^0x[0-9a-fA-F]*$/.test(value)) return utf8ToBytes(value)
  const digits = value.slice(2)
  return hexToBytes(digits.length % 2 ? '0' + digits : digits)
}

export const keccak256 = (value: Uint8Array | Hex): Hex =>
  `0x${bytesToHex(keccak_256(typeof value === 'string' ? toBytes(value) : value))}`

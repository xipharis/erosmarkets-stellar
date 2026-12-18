// The two message formats Eros services sign with ed25519. Both bind the network and the contract.
import { Address, Keypair, Networks, hash, xdr } from '@stellar/stellar-sdk'

const utf8 = (s: string) => new TextEncoder().encode(s)
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
function le(v: bigint, bytes: number) {
  if (v < 0n || v >> BigInt(8 * bytes)) throw new Error('Value does not fit')
  return Uint8Array.from({ length: bytes }, (_, i) => Number((v >> BigInt(8 * i)) & 255n))
}
export const networkId = (passphrase: string = Networks.TESTNET) => new Uint8Array(hash(utf8(passphrase)))

export interface Observation {
  source_id: Uint8Array
  sequence: bigint
  observed_at: bigint
  published_at: bigint
  price_wad: bigint
  impact_bid_wad: bigint
  impact_ask_wad: bigint
  bid_depth_lots: bigint
  ask_depth_lots: bigint
  source_rules_hash: Uint8Array
}

/** sha256(sha256("eros:observation" ‖ vault ‖ network ‖ 1u32) ‖ fields), integers little-endian. */
export function observationDigest(vault: string, marketId: Uint8Array, o: Observation): Uint8Array {
  const domain = hash(concat(utf8('eros:observation'), new Uint8Array(Address.fromString(vault).toBuffer()), networkId(), le(1n, 4)))
  return new Uint8Array(hash(concat(new Uint8Array(domain), marketId, o.source_id, le(o.sequence, 8), le(o.observed_at, 8), le(o.published_at, 8),
    le(o.price_wad, 32), le(o.impact_bid_wad, 32), le(o.impact_ask_wad, 32), le(o.bid_depth_lots, 32), le(o.ask_depth_lots, 32), o.source_rules_hash)))
}

/** What the oracle's signers sign: sha256 of the XDR vector (eros_v1, purpose, network, oracle, payload XDR). */
export function oracleDigest(oracle: string, purpose: 'report' | 'panel' | 'reviewed', payload: xdr.ScVal): Uint8Array {
  const body = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('eros_v1'), xdr.ScVal.scvSymbol(purpose), xdr.ScVal.scvBytes(networkId()),
    Address.fromString(oracle).toScVal(), xdr.ScVal.scvBytes(payload.toXDR())])
  return new Uint8Array(hash(body.toXDR()))
}

/** Signatures in ascending key order, as the oracle requires. */
export function signAll(digest: Uint8Array, keys: Keypair[]) {
  return keys.map((k) => ({ signer: new Uint8Array(k.rawPublicKey()), signature: new Uint8Array(k.sign(digest)) }))
    .sort((a, b) => Buffer.compare(a.signer, b.signer))
}

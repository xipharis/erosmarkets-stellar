import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Keypair, StrKey, xdr } from '@stellar/stellar-sdk'
import { observationDigest, oracleDigest, signAll } from '../src/signing.ts'

// Expected digests come from a Python script that writes out the byte layout by hand (hashlib only, no Stellar SDK).
const fill = (n: number) => new Uint8Array(32).fill(n), contract = StrKey.encodeContract(fill(7)), hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const price = { source_id: fill(2), sequence: 9n, observed_at: 1000n, published_at: 1001n, price_wad: 5n * 10n ** 17n, impact_bid_wad: 49n * 10n ** 16n,
  impact_ask_wad: 51n * 10n ** 16n, bid_depth_lots: 20_000n, ask_depth_lots: 30_000n, source_rules_hash: fill(3) }

test('a price is signed over the vault, the network and every field', () => {
  const digest = hex(observationDigest(contract, fill(1), price))
  assert.equal(digest, '6a4818f83ada6058ac8ffb51f7b6579111a87a1ae497870df6cdb61245ab5e06')
  assert.notEqual(hex(observationDigest(contract, fill(4), price)), digest, 'another market')
  assert.notEqual(hex(observationDigest(StrKey.encodeContract(fill(8)), fill(1), price)), digest, 'another vault')
  assert.throws(() => observationDigest(contract, fill(1), { ...price, price_wad: -1n }), /does not fit/)
})

test('an oracle message is signed for one purpose, so a panel answer cannot pass as a report', () => {
  const payload = xdr.ScVal.scvU32(5), digest = oracleDigest(contract, 'report', payload)
  assert.equal(hex(digest), '0466125d9a533085edd0a47ca48dadf7daaf866b9cd48b0efc2ab9a5bab67453')
  assert.notEqual(hex(oracleDigest(contract, 'panel', payload)), hex(digest))
})

test('signatures verify and come in ascending key order, whoever signs first', () => {
  const [a, b, c] = [Keypair.random(), Keypair.random(), Keypair.random()], digest = fill(5)
  const signed = signAll(digest, [c, a, b])
  assert.deepEqual(signed.map((s) => hex(s.signer)), [a, b, c].map((k) => hex(new Uint8Array(k.rawPublicKey()))).sort())
  for (const s of signed) assert.ok(Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(s.signer)).verify(digest, s.signature))
})

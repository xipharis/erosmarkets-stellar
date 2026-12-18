// Host-only interoperability fixture for tests/cre.rs. These are public test
// seeds for a fixed dummy report. This file is never imported by the workflow.
import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex } from './hex'
import { metadataSuffix } from './metadata'
import { authorize, encodeReport, inputSchema } from './report'
const [oracle, spec, trust] = process.argv.slice(2)
const bytes = (n: number) => new Uint8Array(32).fill(n)
const workflow = bytes(10)
const req = inputSchema.parse({
  marketId: bytesToHex(bytes(1)),
  specHash: '0x' + spec,
  requestedAt: '101900',
  requestCount: 1,
})
const body = encodeReport(oracle, req, { workflow, set: Number(trust) }, 1, bytesToHex(bytes(88)))
const signed = [4, 5, 6]
  .map((n) => ({
    signer: bytesToHex(ed25519.getPublicKey(bytes(n))),
    signature: bytesToHex(ed25519.sign(body.digest, bytes(n))),
  }))
  .sort((a, b) => (a.signer < b.signer ? -1 : 1))
const payload = authorize(body, { threshold: 2, allowed: signed.map((s) => s.signer) }, signed.slice(0, 2))
console.log([bytesToHex(workflow), metadataSuffix, bytesToHex(payload)].map((hex) => hex.slice(2)).join(''))

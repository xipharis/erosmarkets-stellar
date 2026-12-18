// Independent interop fixture for tests/workflows.rs. No Rust or Stellar SDK.
// These deterministic Ed25519 keys are public test data, never live signers.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const sha = (input) => createHash("sha256").update(input).digest();
const network = sha("Test SDF Network ; September 2015");
const contract = sha("eros oracle interop test");

// The ScVal subset used by the three signing payloads. XDR uses big-endian
// words and optional pointers for the contents of vectors and maps.
const cat = (...parts) => Buffer.concat(parts);
const word = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const u32 = (n) => cat(word(3), word(n));
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return cat(word(5), b);
};
const opaque = (t, b) => cat(word(t), word(b.length), b, Buffer.alloc((-b.length) & 3));
const bytes = (b) => opaque(13, b);
const sym = (s) => opaque(15, Buffer.from(s));
const vec = (...v) => cat(word(16), word(1), word(v.length), ...v);
const map = (obj) => {
  const keys = Object.keys(obj).sort();
  return cat(word(17), word(1), word(keys.length), ...keys.map((k) => cat(sym(k), obj[k])));
};
const address = cat(word(18), word(1), contract);
const id = (n) => bytes(Buffer.alloc(32, n));
const hex = (s) => bytes(Buffer.from(s, "hex"));

function vector(purpose, payload, seeds) {
  const encoded = map(payload);
  const envelope = vec(sym("eros_v1"), sym(purpose), bytes(network), address, bytes(encoded));
  const digest = sha(envelope);
  const keys = seeds.map((seed) => {
    const key = createPrivateKey({
      key: cat(Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, seed)),
      format: "der",
      type: "pkcs8",
    });
    const signer = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
    return { signer: signer.toString("hex"), signature: sign(null, digest, key).toString("hex") };
  });
  return {
    payload_xdr: encoded.toString("hex"),
    digest: digest.toString("hex"),
    signatures: keys.sort((a, b) => a.signer < b.signer ? -1 : 1).slice(0, 2),
  };
}

const file = new URL("../../../../crates/eros-oracle-core/tests/fixtures/spechash.json", import.meta.url);
const specHash = JSON.parse(readFileSync(file, "utf8")).vectors[0].specHash.slice(2);
// keccak256("ipfs://evidence") and gateHash for World::listing.
const evidence_uri_hash = hex("721bd8b70e5b1b5f6d6b4c63ac7a4475d0a44651dae0ccfc1414dccd174038e2");
const gate_hash = hex("7f03b1ef5f333c4473a952b4156d77b668dabd69ddc0195e6f46d6e38b0fc6ca");
const common = {
  evidence_uri_hash, attempt: u32(0), early_round: u32(0),
  trust_set_id: u32(1), deadline: u64(151000),
};
console.log(JSON.stringify({
  network_id: network.toString("hex"),
  contract_id: contract.toString("hex"),
  report: vector("report", {
    market_id: id(1), trust_set_id: u32(1), workflow_id: id(10),
    outcome: u32(1), observed_at: u64(101900), value_hash: id(88), spec_hash: hex(specHash),
  }, [4, 5, 6]),
  panel: vector("panel", {
    ...common, market_id: id(2), phase: u32(2), flags: u32(0), gate_hash,
    labels: vec(u32(1), u32(1), u32(1)), calibrated_bps: vec(u32(9000), u32(9500), u32(9600)),
    evidence_hash: id(77),
  }, [7]),
  reviewed: vector("reviewed", {
    ...common, market_id: id(3), outcome: u32(2), note_hash: id(92),
    evidence_hash: id(91), rejected_mask: u32(0), early: cat(word(0), word(0)),
  }, [1, 2, 3]),
}, null, 2));

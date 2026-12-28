// What a passkey may be asked to sign, and what is sent afterwards. Offline: the network's answers are written here, and
// the signature is a stand-in. The live tests check real signatures against the real contracts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Address, Asset, Contract, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, xdr, type Transaction } from "@stellar/stellar-sdk";
import type { StorageAdapter, StoredCredential } from "smart-account-kit";
import { AUTH_LEDGERS, authorizeWith, credentialsOf, expiring, needsOwner } from "../src/lib/stellar/passkey/auth-entries";
import { ACCOUNT_WASM } from "../src/lib/stellar/passkey/config";
import { withDiscovery } from "../src/lib/stellar/passkey/discovery";
import { FeePayer } from "../src/lib/stellar/passkey/fee-payer";
import { DISMISSED } from "../src/lib/stellar/passkey/prompts";
import { PasskeyModule } from "../src/lib/stellar/passkey/wallet";
import { DECLINED } from "../src/lib/stellar/signing-prompt";
import type { Review } from "../src/lib/stellar/signing-review";
import { assertSignedTransaction } from "../src/lib/stellar/signed-transaction";

const LEDGER = 1_000, id = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const owner = id(1), stranger = id(2), target = id(3), payer = Keypair.random();
type Entry = xdr.SorobanAuthorizationEntry;

const call = (amount: bigint) => new Contract(target).call("deposit", Address.fromString(owner).toScVal(), nativeToScVal(amount, { type: "i128" }));
const invoked = (amount: bigint) => {
  const f = (call(amount).body as unknown as { value: { hostFunction: xdr.HostFunction } }).value.hostFunction;
  if (f.type !== "hostFunctionTypeInvokeContract") throw new Error("not a call");
  return f.invokeContract;
};
const entry = ({ by = owner, amount = 5n, expires = LEDGER + AUTH_LEDGERS } = {}): Entry => new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: Address.fromString(by).toScAddress(), nonce: 7n, signatureExpirationLedger: expires, signature: xdr.ScVal.scvVoid() })),
  rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invoked(amount)), subInvocations: [] }) });
const build = (auth: Entry[], { amount = 5n, network = Networks.TESTNET as string, source = payer.publicKey() } = {}): Transaction => new TransactionBuilder(new Account(source, "7"), { fee: "100", networkPassphrase: network })
  .addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(invoked(amount)), auth })).setTimeout(0).build();
const sign = async (e: Entry): Promise<Entry> => {
  const c = credentialsOf(e)!;
  return new xdr.SorobanAuthorizationEntry({ rootInvocation: e.rootInvocation, credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
    new xdr.SorobanAddressCredentials({ address: c.address, nonce: c.nonce, signatureExpirationLedger: c.signatureExpirationLedger, signature: xdr.ScVal.scvBool(true) })) });
};
const never = async (): Promise<Entry> => assert.fail("the passkey was asked");
const sealed = (tx: Transaction, key = payer) => { tx.sign(key); return tx.toXDR(); };

test("the passkey is asked only for this account, this call and a short time", async () => {
  const signed = await authorizeWith(build([entry()]), owner, LEDGER, sign);
  assert.equal(credentialsOf((signed.operations[0] as Operation.InvokeHostFunction).auth![0])!.signature.type, "scvBool");
  const refused = (e: Entry, why: RegExp) => assert.rejects(authorizeWith(build([e]), owner, LEDGER, never), why);
  await refused(entry({ by: stranger }), /another account/);
  await refused(entry({ amount: 6n }), /different action/);
  await refused(entry({ expires: LEDGER }), /waited too long/);
  await refused(entry({ expires: LEDGER + AUTH_LEDGERS + 1 }), /waited too long/);
  const payment = new TransactionBuilder(new Account(payer.publicKey(), "7"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: payer.publicKey(), asset: Asset.native(), amount: "1" })).setTimeout(0).build();
  await assert.rejects(authorizeWith(payment, owner, LEDGER, never), /single contract call/);
});

test("the end of an authorization is fixed before the review", () => {
  const tx = expiring(build([entry({ expires: 0 })]), LEDGER + 3);
  assert.equal(needsOwner(tx), true);
  assert.equal(credentialsOf((tx.operations[0] as Operation.InvokeHostFunction).auth![0])!.signatureExpirationLedger, LEDGER + 3);
  assert.equal(needsOwner(build([])), false);
});

test("only the reviewed action, signed by the passkey and sent by the fee account, is accepted", async () => {
  const unsigned = build([entry()]).toXDR(), good = sealed(await authorizeWith(build([entry()]), owner, LEDGER, sign));
  assert.equal(assertSignedTransaction(unsigned, good, owner), good);
  const other = async (e: Entry, opts?: Parameters<typeof build>[1]) => sealed(build([await sign(e)], opts));
  assert.throws(() => assertSignedTransaction(unsigned, sealed(build([entry()])), owner), /not signed by the selected account/);
  const changed = { amount: await other(entry({ amount: 6n }), { amount: 6n }), entry: await other(entry({ amount: 6n })), account: await other(entry({ by: stranger })),
    expiry: await other(entry({ expires: LEDGER + 9_999 })), extra: sealed(build([await sign(entry()), await sign(entry())])), sender: await other(entry(), { source: Keypair.random().publicKey() }) };
  for (const [what, xdr] of Object.entries(changed)) assert.throws(() => assertSignedTransaction(unsigned, xdr, owner), /changed the transaction/, what);
  const mainnet = await other(entry(), { network: Networks.PUBLIC });
  assert.throws(() => assertSignedTransaction(unsigned, mainnet, owner), /not signed/);
  const wrongSender = sealed(await authorizeWith(build([entry()]), owner, LEDGER, sign), Keypair.random());
  assert.throws(() => assertSignedTransaction(unsigned, wrongSender, owner), /not signed/);
});

const memory = () => { const kept = new Map<string, string>(); return { kept, store: () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } }) }; };

test("the fee account is funded once, replaced when it runs low, and signs only as itself", async () => {
  const { store } = memory(), funded: string[] = [];
  let left: bigint | undefined = 9_000n * 10_000_000n;
  const fees = new FeePayer(store, async (a) => { funded.push(a); }, async () => left);
  const [first, same] = await Promise.all([fees.ready(), fees.ready()]);
  assert.equal(first, same);
  assert.equal(await fees.ready(), first);
  assert.deepEqual(funded, [first]);
  assert.doesNotThrow(() => assertSignedTransaction(build([], { source: first }).toXDR(), fees.sign(build([], { source: first })), first));
  left = 1n;
  const second = await fees.ready();
  assert.notEqual(second, first);
  assert.throws(() => fees.sign(build([], { source: first })), /fee account changed/);
});

test("a fee account the faucet could not fund is not remembered", async () => {
  const { kept, store } = memory();
  await assert.rejects(new FeePayer(store, async () => { throw new Error("faucet down"); }, async () => undefined).ready(), /faucet down/);
  assert.equal(kept.size, 0);
});

/** The two questions signing asks the network: the newest ledger, and what the signed call costs. */
function network(t: { mock: { method: typeof import("node:test").mock.method } }) {
  const simulated: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const { id, method, params } = JSON.parse(String(init?.body)) as { id: unknown; method: string; params?: { transaction: string } };
    if (method === "simulateTransaction") simulated.push(params!.transaction);
    const result = method === "simulateTransaction" ? { latestLedger: LEDGER, error: "HostError: Error(Contract, #1)", events: [] }
      : { id: "00".repeat(32), sequence: LEDGER, protocolVersion: "30", closeTime: String(Math.floor(Date.now() / 1000)) };
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  return simulated;
}
const closed = () => Object.assign(new Error("not allowed"), { name: "NotAllowedError" });

test("a closed prompt can be opened again, and cancelling sends nothing", async (t) => {
  const simulated = network(t), { store } = memory();
  const fees = new FeePayer(store, async () => {}, async () => 9_000n * 10_000_000n), source = await fees.ready();
  let asked = 0, retries = 0, again = true;
  const accounts = { saved: async () => [], open: async (a: string) => a, find: async () => owner, create: async () => owner,
    authorize: async (_: string, e: Entry) => { if (asked++ === 0) throw closed(); return sign(e); } };
  const wallet = new PasskeyModule(async () => accounts, { connect: async () => undefined, retry: async () => { retries++; return again; } }, fees, async () => true);
  const xdr = build([entry()], { source }).toXDR(), opts = { networkPassphrase: Networks.TESTNET as string, address: owner };
  // The fake network refuses the call, so a failure here is proof that the signed action got as far as the second simulation.
  await assert.rejects(wallet.signTransaction(xdr, opts), /Contract error 1/);
  assert.deepEqual([asked, retries, simulated.length], [2, 1, 1]);
  asked = 0; again = false;
  await assert.rejects(wallet.signTransaction(xdr, opts), { message: DISMISSED });
  assert.equal(simulated.length, 1);
  await assert.rejects(wallet.getAddress(), { message: DISMISSED });
  await assert.rejects(wallet.signTransaction(xdr, { ...opts, networkPassphrase: Networks.PUBLIC }), /only sign for Stellar testnet/);
  await assert.rejects(wallet.signTransaction(xdr, { ...opts, address: payer.publicKey() }), /Connect a passkey account/);
});

test("the popup comes before the passkey, also for what only the fee account signs", async (t) => {
  const simulated = network(t), { store } = memory(), fees = new FeePayer(store, async () => {}, async () => 9_000n * 10_000_000n), source = await fees.ready();
  const order: string[] = [], shown: Review[] = [];
  let yes = false;
  const accounts = { saved: async () => [], open: async (a: string) => a, find: async () => owner, create: async () => owner, authorize: async (_: string, e: Entry) => { order.push("passkey"); return sign(e); } };
  const wallet = new PasskeyModule(async () => accounts, { connect: async () => undefined, retry: async () => false }, fees, async (what) => { order.push("popup"); shown.push(what); return yes; });
  const opts = { networkPassphrase: Networks.TESTNET as string, address: owner }, action = build([entry()], { source }).toXDR();
  const purchase = new TransactionBuilder(new Account(source, "7"), { fee: "100", networkPassphrase: Networks.TESTNET }).addOperation(Operation.bumpSequence({ bumpTo: "9" })).setTimeout(0).build().toXDR();
  for (const xdr of [action, purchase]) await assert.rejects(wallet.signTransaction(xdr, opts), { message: DECLINED });
  assert.deepEqual([order, simulated.length], [["popup", "popup"], 0]);
  assert.deepEqual(shown.map((r) => r.passkey), [true, false]);
  yes = true; order.length = 0;
  await assert.rejects(wallet.signTransaction(action, opts), /Contract error 1/); // Signed: only the fake network's second simulation refuses it.
  assert.deepEqual(order, ["popup", "passkey"]);
  assertSignedTransaction(purchase, (await wallet.signTransaction(purchase, opts)).signedTxXdr, source);
  assert.deepEqual(order, ["popup", "passkey", "popup"]);
});

test("a passkey from another device is found through the network, and a failed lookup is not an answer", async (t) => {
  const known = { credentialId: "AQID", contractId: owner } as StoredCredential, storage = { get: async (id: string) => id === known.credentialId ? known : null } as unknown as StorageAdapter;
  const passkey = Buffer.from([9, 9, 9]), salt = BigInt(`0x${(await import("node:crypto")).createHash("sha256").update(passkey).digest("hex")}`).toString();
  const contracts = [{ contract_id: stranger, derived_address: true, first_seen_ledger: 55 }];
  const indexer = { lookupByCredentialId: async () => ({ contracts }) } as unknown as Parameters<typeof withDiscovery>[1] extends () => infer I ? I : never;
  const records = [{ function: "x", salt: "1", transaction_hash: "wrong" }, { function: "x", salt, transaction_hash: "right" }];
  const fetched = t.mock.method(globalThis, "fetch", async () => Response.json({ _embedded: { records } }));
  const get = (from = indexer) => withDiscovery(storage, () => from).get(passkey.toString("base64url"));
  assert.equal(await withDiscovery(storage, () => indexer).get("AQID"), known);
  assert.equal(fetched.mock.callCount(), 0);
  const found = await get();
  assert.deepEqual([found?.contractId, found?.creationTransactionHash, found?.creationLedger, found?.birthWasmHash], [stranger, "right", 55, ACCOUNT_WASM]);
  assert.equal(found && "publicKey" in found, false); // the kit must take the key from the chain
  records.pop();
  assert.equal(await get(), null);
  t.mock.method(console, "warn", () => {});
  fetched.mock.mockImplementation(async () => { throw new Error("offline"); });
  assert.equal(await get(), null);
});

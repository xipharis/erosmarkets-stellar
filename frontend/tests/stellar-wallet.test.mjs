import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { assertSignedTransaction } from "../src/lib/stellar/signed-transaction.ts";
import { DECLINED, SigningPrompts } from "../src/lib/stellar/signing-prompt.ts";
import { TestWalletModule } from "../src/lib/stellar/test-wallet.ts";

const owner = Keypair.random(), stranger = Keypair.random();
const build = (network = Networks.TESTNET, amount = "1") => new TransactionBuilder(new Account(owner.publicKey(), "7"), { fee: "100", networkPassphrase: network })
  .addOperation(Operation.payment({ destination: stranger.publicKey(), asset: Asset.native(), amount })).setTimeout(0).build();
const signedBy = (tx, key) => { const copy = tx.clone ? tx.clone() : TransactionBuilder.fromXDR(tx.toXDR(), tx.networkPassphrase); copy.sign(key); return copy.toXDR(); };

test("only the reviewed transaction, signed by the selected account for testnet, is accepted", () => {
  const tx = build(), xdr = tx.toXDR();
  assert.equal(assertSignedTransaction(xdr, signedBy(tx, owner), owner.publicKey()), signedBy(tx, owner));
  assert.throws(() => assertSignedTransaction(xdr, xdr, owner.publicKey()), /not signed/);
  assert.throws(() => assertSignedTransaction(xdr, signedBy(tx, stranger), owner.publicKey()), /not signed/);
  assert.throws(() => assertSignedTransaction(xdr, signedBy(build(Networks.TESTNET, "2"), owner), owner.publicKey()), /changed the transaction/);
  // The same operations signed for mainnet carry a signature over a different hash.
  assert.throws(() => assertSignedTransaction(xdr, signedBy(build(Networks.PUBLIC), owner), owner.publicKey()), /not signed/);
  const bump = TransactionBuilder.buildFeeBumpTransaction(owner, "200", TransactionBuilder.fromXDR(signedBy(tx, owner), Networks.TESTNET), Networks.TESTNET);
  bump.sign(owner);
  assert.throws(() => assertSignedTransaction(xdr, bump.toXDR(), owner.publicKey()), /different kind/);
});

test("the test wallet keeps one funded account, signs for it, and refuses mainnet", async () => {
  const kept = new Map(), funded = [];
  const store = () => ({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } });
  const asked = [];
  let yes = true;
  const wallet = new TestWalletModule(store, async (a) => { funded.push(a); }, async (what) => { asked.push(what); return yes; });
  const { address } = await wallet.getAddress();
  assert.equal((await new TestWalletModule(store, async () => assert.fail("funded twice")).getAddress()).address, address);
  assert.deepEqual(funded, [address]);
  const xdr = new TransactionBuilder(new Account(address, "0"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.bumpSequence({ bumpTo: "9" })).setTimeout(0).build().toXDR();
  const { signedTxXdr } = await wallet.signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address });
  assertSignedTransaction(xdr, signedTxXdr, address);
  assert.equal(asked.length, 1);
  yes = false;
  await assert.rejects(wallet.signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address }), { message: DECLINED });
  assert.equal(asked.length, 2);
  await assert.rejects(wallet.signTransaction(xdr, { networkPassphrase: Networks.PUBLIC, address }), /only signs for Stellar testnet/);
  await assert.rejects(wallet.signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address: stranger.publicKey() }), /not in the test wallet/);
});

test("an account the faucet could not create is not remembered", async () => {
  const kept = new Map();
  const wallet = new TestWalletModule(() => ({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } }), async () => { throw new Error("down"); });
  await assert.rejects(wallet.getAddress(), /down/);
  assert.equal(kept.size, 0);
});

test("nothing is signed while the popup is open, and a replaced question counts as a no", async () => {
  const kept = new Map(), prompts = new SigningPrompts();
  const wallet = new TestWalletModule(() => ({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } }), async () => {}, prompts.ask);
  const { address } = await wallet.getAddress(), opts = { networkPassphrase: Networks.TESTNET, address };
  const xdr = new TransactionBuilder(new Account(address, "0"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.bumpSequence({ bumpTo: "9" })).setTimeout(0).build().toXDR();
  const settled = [], sign = (name) => wallet.signTransaction(xdr, opts).then(() => settled.push(`${name} signed`), (e) => settled.push(`${name}: ${e.message}`));
  const first = sign("first");
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(prompts.current());
  assert.deepEqual(settled, []);
  const second = sign("second");
  await first;
  assert.deepEqual(settled, [`first: ${DECLINED}`]);
  prompts.current().answer(true);
  await second;
  assert.deepEqual(settled, [`first: ${DECLINED}`, "second signed"]);
  assert.equal(prompts.current(), undefined);
});

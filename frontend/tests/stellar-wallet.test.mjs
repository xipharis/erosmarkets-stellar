import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { assertSignedTransaction } from "../src/lib/stellar/signed-transaction.ts";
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
  const wallet = new TestWalletModule(store, async (a) => { funded.push(a); });
  const { address } = await wallet.getAddress();
  assert.equal((await new TestWalletModule(store, async () => assert.fail("funded twice")).getAddress()).address, address);
  assert.deepEqual(funded, [address]);
  const xdr = new TransactionBuilder(new Account(address, "0"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.bumpSequence({ bumpTo: "9" })).setTimeout(0).build().toXDR();
  const { signedTxXdr } = await wallet.signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address });
  assertSignedTransaction(xdr, signedTxXdr, address);
  await assert.rejects(wallet.signTransaction(xdr, { networkPassphrase: Networks.PUBLIC, address }), /only signs for Stellar testnet/);
  await assert.rejects(wallet.signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address: stranger.publicKey() }), /not in the test wallet/);
});

test("an account the faucet could not create is not remembered", async () => {
  const kept = new Map();
  const wallet = new TestWalletModule(() => ({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } }), async () => { throw new Error("down"); });
  await assert.rejects(wallet.getAddress(), /down/);
  assert.equal(kept.size, 0);
});

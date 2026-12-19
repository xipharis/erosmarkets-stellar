import { FeeBumpTransaction, Keypair, StrKey, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE } from "./network";

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

function plain(xdr: string): Transaction {
  const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE);
  if (tx instanceof FeeBumpTransaction) throw new Error("The wallet returned a different kind of transaction. Nothing was sent.");
  return tx;
}

/**
 * A wallet hands back a whole envelope, so check it before it is sent: it must be the transaction the user reviewed,
 * signed by the selected account. The hash covers the network passphrase, so a signature made for mainnet fails too.
 */
export function assertSignedTransaction(unsignedXdr: string, signedXdr: string, address: string): string {
  if (!StrKey.isValidEd25519PublicKey(address)) throw new Error("Select a Stellar account before continuing.");
  const expected = plain(unsignedXdr).hash(), signed = plain(signedXdr);
  if (!same(expected, signed.hash())) throw new Error("The wallet changed the transaction, or signed it for another network. Nothing was sent.");
  const key = Keypair.fromPublicKey(address);
  const valid = signed.signatures.some((s) => {
    try { return key.verify(expected, s.signature); } catch { return false; }
  });
  if (!valid) throw new Error("The transaction was not signed by the selected account. Nothing was sent.");
  return signedXdr;
}

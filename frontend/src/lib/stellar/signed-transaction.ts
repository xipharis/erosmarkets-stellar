import { FeeBumpTransaction, Keypair, StrKey, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE } from "./network";
import { ownerSigned, reviewed } from "./passkey/auth-entries";

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

function plain(xdr: string): Transaction {
  const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE);
  if (tx instanceof FeeBumpTransaction) throw new Error("The wallet returned a different kind of transaction. Nothing was sent.");
  return tx;
}

/**
 * A wallet hands back a whole envelope, so check it before it is sent: it must be the transaction the user reviewed,
 * signed by the selected account. The hash covers the network passphrase, so a signature made for mainnet fails too.
 * A contract account signs entries inside the transaction instead, and the account that sends it signs the envelope.
 */
export function assertSignedTransaction(unsignedXdr: string, signedXdr: string, address: string): string {
  const contract = StrKey.isValidContract(address);
  if (!contract && !StrKey.isValidEd25519PublicKey(address)) throw new Error("Select a Stellar account before continuing.");
  const unsigned = plain(unsignedXdr), signed = plain(signedXdr), expected = signed.hash();
  if (!same(contract ? reviewed(unsigned) : unsigned.hash(), contract ? reviewed(signed) : expected)) throw new Error("The wallet changed the transaction, or signed it for another network. Nothing was sent.");
  if (contract && !ownerSigned(signed)) throw new Error("The action was not signed by the selected account. Nothing was sent.");
  const key = Keypair.fromPublicKey(contract ? unsigned.source : address);
  const valid = signed.signatures.some((s) => {
    try { return key.verify(expected, s.signature); } catch { return false; }
  });
  if (!valid) throw new Error("The transaction was not signed by the selected account. Nothing was sent.");
  return signedXdr;
}

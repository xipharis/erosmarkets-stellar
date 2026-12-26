// A contract account cannot sign a transaction. It signs an authorization entry inside one, and another account sends it.
// These helpers decide which entries may be shown to a passkey, and compare what came back with what was reviewed.
import { Address, Operation, SorobanDataBuilder, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";

type Entry = xdr.SorobanAuthorizationEntry;
/** How long a signed entry stays usable: the three minutes a transaction may wait, plus slack for fast ledgers. */
export const AUTH_LEDGERS = 48;

/** Undefined where the transaction's own signature authorizes, which is the fee account acting for itself. */
export function credentialsOf(e: Entry): xdr.SorobanAddressCredentials | undefined {
  const c = e.credentials;
  switch (c.type) {
    case "sorobanCredentialsSourceAccount": return undefined;
    case "sorobanCredentialsAddress": return c.address;
    case "sorobanCredentialsAddressV2": return c.addressV2;
    default: throw new Error("This action needs a kind of authorization the app does not support.");
  }
}
function withCredentials(e: Entry, change: { expires?: number; signature?: xdr.ScVal }): Entry {
  const c = credentialsOf(e);
  if (!c) return e;
  const next = new xdr.SorobanAddressCredentials({ address: c.address, nonce: c.nonce, signatureExpirationLedger: change.expires ?? c.signatureExpirationLedger, signature: change.signature ?? c.signature });
  return new xdr.SorobanAuthorizationEntry({ rootInvocation: e.rootInvocation,
    credentials: e.credentials.type === "sorobanCredentialsAddressV2" ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(next) : xdr.SorobanCredentials.sorobanCredentialsAddress(next) });
}

/** The single contract call in a transaction, or undefined for one that calls no contract. */
export function invocation(tx: Transaction): Operation.InvokeHostFunction | undefined {
  const [op, ...more] = tx.operations;
  return !more.length && op?.type === "invokeHostFunction" ? op : undefined;
}
export function calledContract(tx: Transaction): string {
  const f = invocation(tx)?.func;
  if (f?.type !== "hostFunctionTypeInvokeContract") throw new Error("A passkey only signs a single contract call.");
  return Address.fromScAddress(f.invokeContract.contractAddress).toString();
}
const withAuth = (tx: Transaction, op: Operation.InvokeHostFunction, auth: Entry[], opts?: { fee: string; sorobanData: xdr.SorobanTransactionData }) =>
  TransactionBuilder.cloneFrom(tx, opts).clearOperations().addOperation(Operation.invokeHostFunction({ source: op.source, func: op.func, auth })).build();

export const needsOwner = (tx: Transaction) => !!invocation(tx)?.auth?.some(credentialsOf);
/** Fix when the authorization ends before anyone reviews or signs it. */
export function expiring(tx: Transaction, ledger: number): Transaction {
  const op = invocation(tx);
  return op && needsOwner(tx) ? withAuth(tx, op, op.auth!.map((e) => withCredentials(e, { expires: ledger }))) : tx;
}

/**
 * Check an unsigned transaction before the passkey is asked for anything. The RPC server proposes the entries, so each
 * must be for this account, for exactly the call in the transaction, and end soon.
 */
export async function authorizeWith(tx: Transaction, owner: string, ledger: number, sign: (entry: Entry) => Promise<Entry>): Promise<Transaction> {
  const op = invocation(tx);
  if (op?.func.type !== "hostFunctionTypeInvokeContract") throw new Error("A passkey only signs a single contract call.");
  const call = op.func.invokeContract.toXDR("base64"), auth: Entry[] = [];
  for (const e of op.auth ?? []) {
    const c = credentialsOf(e);
    if (!c) { auth.push(e); continue; }
    if (Address.fromScAddress(c.address).toString() !== owner) throw new Error("This action needs another account's signature.");
    const root = e.rootInvocation.function;
    if (root.type !== "sorobanAuthorizedFunctionTypeContractFn" || root.contractFn.toXDR("base64") !== call) throw new Error("The network asked for a signature on a different action. Nothing was signed.");
    if (c.signatureExpirationLedger <= ledger || c.signatureExpirationLedger > ledger + AUTH_LEDGERS) throw new Error("This action waited too long. Nothing was signed. Try again.");
    auth.push(await sign(e));
  }
  return withAuth(tx, op, auth);
}

/** What the user reviewed: everything except the signatures and the resources, which change once signatures exist. */
export function reviewed(tx: Transaction): Uint8Array {
  const op = invocation(tx);
  if (!op) return tx.hash();
  return withAuth(tx, op, (op.auth ?? []).map((e) => withCredentials(e, { signature: xdr.ScVal.scvVoid() })), { fee: "100", sorobanData: new SorobanDataBuilder().build() }).hash();
}
export const ownerSigned = (tx: Transaction) => (invocation(tx)?.auth ?? []).every((e) => credentialsOf(e)?.signature.type !== "scvVoid");

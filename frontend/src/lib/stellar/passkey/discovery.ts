import { hash, xdr } from "@stellar/stellar-sdk";
import type { IndexerClient, StorageAdapter, StoredCredential } from "smart-account-kit";
import { HORIZON_URL } from "../network";
import { ACCOUNT_WASM } from "./config";

type Creation = { function: string; salt: string; transaction_hash: string };

/**
 * Where a passkey from another device had its account created. The public indexer knows the account and the ledger, but
 * leaves out the transaction, without which the kit refuses to connect. The ledger's own record names it.
 *
 * This is only a hint. The kit then checks that transaction's deployer, code and first signer, the signer the account
 * has now, and a fresh signature by the passkey.
 */
async function creationOf(indexer: IndexerClient, credentialId: string): Promise<StoredCredential | null> {
  // Browsers have no base64url decoder of their own.
  const id = Uint8Array.from(atob(credentialId.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)), { contracts } = await indexer.lookupByCredentialId(xdr.encodeBytes(id, "hex"));
  const account = contracts.find((c) => c.derived_address);
  if (!account) return null;
  const r = await fetch(`${HORIZON_URL}/ledgers/${account.first_seen_ledger}/operations?limit=200`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return null;
  // An account's address is derived from its passkey's id, through this salt.
  const salt = BigInt(`0x${xdr.encodeBytes(hash(id), "hex")}`).toString();
  const made = ((await r.json()) as { _embedded: { records: Creation[] } })._embedded.records.find((o) => o.salt === salt);
  if (!made) return null;
  // No public key: the kit then takes it from the creation, and does not treat this as an account this browser approved.
  return { credentialId, contractId: account.contract_id, birthWasmHash: ACCOUNT_WASM, creationTransactionHash: made.transaction_hash, creationLedger: account.first_seen_ledger, createdAt: Date.now() } as StoredCredential;
}

/** The browser's saved passkeys, with unknown ones looked up on the network. */
export function withDiscovery(storage: StorageAdapter, indexer: () => IndexerClient | null): StorageAdapter {
  const get: StorageAdapter["get"] = async (id) => {
    const known = await storage.get(id), from = indexer();
    if (known || !from) return known;
    // Without a hint the kit asks the indexer itself, and explains what is missing.
    return creationOf(from, id).catch((e) => { console.warn("Passkey account lookup failed", e); return null; });
  };
  return new Proxy(storage, { get: (target, key) => {
    if (key === "get") return get;
    const value: unknown = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

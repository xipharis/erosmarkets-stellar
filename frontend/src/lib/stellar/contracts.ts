// The deployment's contracts, reads that say which ledger they ran at, and the few plain RPC calls the app needs.
import { connect, valueOf, type ContractName, type Signer } from "@eros/stellar-clients/contracts";
import { lastLedger } from "@eros/stellar-clients/ledger";
import { contracts, marketByEngine } from "@/config/deployment";
import { PublicError } from "../public-error";
import { fromHex } from "./read-shape";
import { NETWORK_PASSPHRASE, RPC_URL } from "./network";

export const contract = <N extends ContractName>(name: N, by?: Signer) => connect(name, contracts[name].address, by, RPC_URL);

/** The market id as the contracts take it. Only markets of the reviewed deployment have one. */
export function marketId(engine: string) {
  if (!marketByEngine(engine)) throw new PublicError("This market is not part of the verified deployment.");
  return { market_id: fromHex(engine) };
}

type Simulated = Parameters<typeof valueOf>[0];
type Value<T extends Simulated> = ReturnType<typeof valueOf<T["result"]>>;
/** Simulate a read. RPC serves the newest ledger only, so `minLedger` can refuse a node that has fallen behind but cannot go back. */
export async function readAt<T extends Simulated>(call: Promise<T>, minLedger = 0n): Promise<{ ledger: bigint; value: Value<T> }> {
  const tx = await call, ledger = BigInt((tx.simulation as { latestLedger?: number } | undefined)?.latestLedger ?? 0);
  const value = valueOf(tx) as Value<T>;
  if (ledger < minLedger) throw new PublicError("The network node is behind the ledger already shown. Retrying.");
  return { ledger, value };
}
export const readNow = async <T extends Simulated>(call: Promise<T>, minLedger?: bigint) => (await readAt(call, minLedger)).value;

export async function rpcCall<T>(method: string, params?: unknown, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(15000);
  const r = await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!r.ok) throw new PublicError(r.status === 429 ? "The testnet RPC is busy. Retrying." : "The testnet RPC did not answer.");
  const body = await r.json() as { result?: T; error?: { message?: string } };
  if (body.result === undefined) throw new PublicError(`Testnet RPC: ${body.error?.message ?? "no result"}`);
  return body.result;
}

export type Ledger = { number: bigint; timestamp: bigint; hash: `0x${string}` };
const times = new Map<bigint, bigint>();
/** A ledger is final when it closes and there are no forks, so its sequence number identifies it. */
export const ledgerId = (sequence: bigint) => `0x${sequence.toString(16).padStart(64, "0")}` as const;
export function closedLedger(sequence: bigint, timestamp: bigint): Ledger {
  times.set(sequence, timestamp);
  if (times.size > 512) times.delete(times.keys().next().value!);
  return { number: sequence, timestamp, hash: ledgerId(sequence) };
}
export async function latestLedger(): Promise<Ledger> {
  const l = await lastLedger((method) => rpcCall(method));
  return closedLedger(BigInt(l.sequence), l.time);
}
export async function ledgerAt(sequence: bigint): Promise<Ledger> {
  const known = times.get(sequence);
  if (known !== undefined) return { number: sequence, timestamp: known, hash: ledgerId(sequence) };
  const { ledgers } = await rpcCall<{ ledgers: { sequence: number; ledgerCloseTime: string }[] }>("getLedgers", { startLedger: Number(sequence), pagination: { limit: 1 } });
  const l = ledgers.find((x) => BigInt(x.sequence) === sequence);
  if (!l) throw new PublicError("That ledger is no longer available from the network.");
  return closedLedger(sequence, BigInt(l.ledgerCloseTime));
}

/** An account's USDC, in the contracts' six-decimal atoms. No trustline, or no account yet, means none. A contract account's balance is kept by the USDC contract. */
export async function usdcAtoms(owner: string): Promise<bigint> {
  const { StrKey, Keypair, rpc, xdr } = await import("@stellar/stellar-sdk");
  const { USDC, UNITS_PER_ATOM } = await import("@eros/stellar-clients/network");
  if (StrKey.isValidContract(owner)) return BigInt((await new rpc.Server(RPC_URL).getAssetBalance(owner, USDC, NETWORK_PASSPHRASE)).balanceEntry?.amount ?? 0) / UNITS_PER_ATOM;
  if (!StrKey.isValidEd25519PublicKey(owner)) return 0n;
  const key = xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId: Keypair.fromPublicKey(owner).xdrAccountId(), asset: USDC.toTrustLineXDRObject() }));
  const entry = (await new rpc.Server(RPC_URL).getLedgerEntries(key)).entries[0]?.val;
  if (!entry) return 0n;
  if (entry.type !== "trustline") throw new Error(`Unexpected ledger entry ${entry.type}.`);
  return BigInt(entry.value.balance) / UNITS_PER_ATOM;
}

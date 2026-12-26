// The Stellar build's `@/lib/deployment-check`: before money moves, prove that the network is testnet and that every
// contract still runs the reviewed code. A contract's running code hash is public ledger state.
import { contracts, deployment, marketByEngine, markets } from "@/config/deployment";
import { PublicError } from "../public-error";
import { ledgerAt, ledgerId, rpcCall, type Ledger } from "./contracts";
import { NETWORK_PASSPHRASE, RPC_URL } from "./network";

const TTL_MS = 300_000;
const known = (target: string) => !!marketByEngine(target) || target === deployment.risk.collateralToken || Object.values(contracts).some((c) => c.address === target)
  || markets.some((m) => m.stellar.yes === target || m.stellar.no === target);

export function deploymentCacheKey(target: string): string {
  if (!known(target)) throw new PublicError("Contract is not part of a reviewed deployment.");
  return `stellar:${contracts.vault.address}`;
}

let network: Promise<void> | undefined;
export function ensureNetwork(): Promise<void> {
  network ??= rpcCall<{ passphrase: string }>("getNetwork").then((n) => {
    if (n.passphrase !== NETWORK_PASSPHRASE) throw new PublicError("RPC network does not match this deployment.");
  }).catch((e) => { network = undefined; throw e; });
  return network;
}

/** The code hash each contract runs now, by address. */
export async function runningCode(addresses: string[]): Promise<Map<string, string>> {
  const { Address, Contract, rpc } = await import("@stellar/stellar-sdk");
  const { entries } = await new rpc.Server(RPC_URL).getLedgerEntries(...addresses.map((a) => new Contract(a).getFootprint()));
  return new Map(entries.map((e) => {
    if (e.val.type !== "contractData") return ["", ""];
    const { contract, val } = e.val.value, code = val.type === "scvContractInstance" ? val.value.executable : undefined;
    return [Address.fromScAddress(contract).toString(), code?.type === "contractExecutableWasm" ? code.wasmHash.toString() : ""];
  }));
}

async function verify() {
  await ensureNetwork();
  const reviewed = Object.entries(contracts), running = await runningCode(reviewed.map(([, c]) => c.address));
  for (const [name, c] of reviewed) if (running.get(c.address) !== c.wasm) throw new PublicError(`Deployment verification failed: the ${name} contract does not run the reviewed code.`);
}

let verified: { promise: Promise<void>; until: number } | undefined;
export async function ensureDeployment(target?: string): Promise<void> {
  if (target !== undefined && !known(target)) throw new PublicError("Contract is not part of a reviewed deployment.");
  if (!verified || Date.now() >= verified.until) {
    const entry = { promise: verify(), until: Date.now() + TTL_MS };
    entry.promise.catch(() => { if (verified === entry) verified = undefined; });
    verified = entry;
  }
  return verified.promise;
}

/** Closed ledgers are final, so there is no fork to re-check after the read; the ledger only has to exist. */
export async function canonicalRead<T>(blockNumber: bigint, read: (anchor: Ledger) => Promise<T>, expectedHash?: string): Promise<T> {
  if (expectedHash !== undefined && ledgerId(blockNumber) !== expectedHash) throw new PublicError("Read block changed; retry.");
  return read(await ledgerAt(blockNumber));
}

import { StrKey } from "@stellar/stellar-sdk";
import { FRIENDBOT_URL, RPC_URL } from "./network";

const STROOPS = 10_000_000n;
/** A passkey account is a contract: no XLM of its own to pay fees with, and no trustlines. */
export const isContractAccount = (address: string) => StrKey.isValidContract(address);

/** XLM balance in stroops, or undefined when the account has not been created on testnet yet. */
export async function xlmBalance(address: string): Promise<bigint | undefined> {
  const { Keypair, rpc, xdr } = await import("@stellar/stellar-sdk");
  // The SDK's balance helper looks for a trustline, which native XLM does not have.
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }));
  const { entries } = await new rpc.Server(RPC_URL).getLedgerEntries(key);
  const entry = entries[0]?.val;
  if (!entry) return undefined;
  if (entry.type !== "account") throw new Error(`Unexpected ledger entry ${entry.type}.`);
  return BigInt(entry.value.balance);
}

export const formatXlm = (stroops: bigint) => `${stroops / STROOPS}.${((stroops % STROOPS) / 100_000n).toString().padStart(2, "0")} XLM`;

export async function requestTestXlm(address: string) {
  const r = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(address)}`);
  if (r.ok) return;
  // Friendbot creates an account once, and answers 400 for one that exists.
  throw new Error(r.status === 400 ? "This account already received its test XLM." : "The testnet faucet did not answer. Try again in a minute.");
}

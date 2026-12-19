import { Account, Address, Contract, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { PublicError } from "../public-error";
import { NETWORK_PASSPHRASE, RPC_URL } from "./network";

// Reads need a well-formed source account but never use it.
const NOBODY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** A token balance in the token's own units (YES and NO count six decimals, like the contracts' atoms). */
export async function tokenAtoms(token: string, owner: string): Promise<bigint> {
  const tx = new TransactionBuilder(new Account(NOBODY, "0"), { fee: "100", networkPassphrase: NETWORK_PASSPHRASE }).setTimeout(60)
    .addOperation(new Contract(token).call("balance", Address.fromString(owner).toScVal())).build();
  const r = await new rpc.Server(RPC_URL).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(r) || !r.result) throw new PublicError("Could not read a token balance.");
  return scValToNative(r.result.retval) as bigint;
}

// One action from preview to result: simulate it, let the wallet sign exactly that, send it, and wait for the ledger.
import { valueOf, withMargin } from "@eros/stellar-clients/contracts";
import { engineBatch, type EngineEvent } from "@eros/stellar-clients/events";
import { StrKey, TransactionBuilder, rpc, type Transaction, type contract as sdk } from "@stellar/stellar-sdk";
import { contracts } from "@/config/deployment";
import { xlmBalance } from "./account";
import { prepare, type StellarCall } from "./calls";
import { latestLedger } from "./contracts";
import { NotSent } from "./errors";
import { NETWORK_PASSPHRASE, RPC_URL } from "./network";
import { AUTH_LEDGERS, expiring, needsOwner } from "./passkey/auth-entries";
import { assertSignedTransaction } from "./signed-transaction";
import { REFUSED, submit } from "./submit";

export type Step = { phase: "preflight" | "signature" | "confirmation"; step: string; hash?: string };
export type SendContext = {
  owner: string;
  /** Sends the transaction and pays its fee. The owner itself, unless the owner is a contract account. */
  payer: string;
  sign: (xdr: string) => Promise<string>;
  /** Throws once the wallet that started this sequence is no longer the selected one. */
  assertCurrent: () => void;
  onStep: (s: Step) => void;
};
export type Landed = { hash: string; ledger: number; events: EngineEvent[] };

async function build(c: StellarCall, ctx: SendContext): Promise<Transaction> {
  const [ledger, xlm] = await Promise.all([latestLedger(), xlmBalance(ctx.payer)]);
  if (Math.abs(Date.now() - Number(ledger.timestamp) * 1000) > 30_000) throw new NotSent("The network's latest ledger is old. Refresh before signing.");
  if (xlm === undefined) throw new NotSent("This account does not exist on testnet yet. Open your wallet menu and choose Get test XLM.");
  await c.validate?.(ledger.number);
  const signTransaction = async () => { throw new Error("Signing happens after the preview."); };
  const p = await prepare(c, { owner: ctx.owner, publicKey: ctx.payer, signTransaction });
  // What a contract account signs ends soon after the transaction itself would.
  const until = Number(ledger.number) + AUTH_LEDGERS;
  if ("classic" in p) return expiring(p.classic, until);
  valueOf(p.contract); // A call the contract would refuse stops here, with the contract's reason.
  const others = p.contract.needsNonInvokerSigningBy().filter((a) => a !== ctx.owner);
  if (others.length) throw new NotSent("This action needs another account's signature.");
  const tx = withMargin(p.contract as sdk.AssembledTransaction<unknown>).built!;
  const fee = BigInt(tx.fee);
  if (xlm < fee) throw new NotSent(REFUSED.txInsufficientBalance);
  return expiring(tx, until);
}

export async function sendCall(c: StellarCall, ctx: SendContext): Promise<Landed> {
  const server = new rpc.Server(RPC_URL);
  for (let attempt = 1; ; attempt++) {
    ctx.onStep({ phase: "preflight", step: `Simulating ${c.label}` });
    const tx = await build(c, ctx), unsigned = tx.toXDR();
    ctx.assertCurrent();
    const where = ctx.payer === ctx.owner ? "in your wallet" : "with your passkey";
    ctx.onStep({ phase: "signature", step: ctx.payer !== ctx.owner && !needsOwner(tx) ? `Sending ${c.label}`
      : attempt === 1 ? `Confirm ${c.label} ${where}` : `The market moved before ${c.label} was recorded, so nothing changed. Confirm the updated transaction ${where}` });
    const signed = TransactionBuilder.fromXDR(assertSignedTransaction(unsigned, await ctx.sign(unsigned), ctx.owner), NETWORK_PASSPHRASE) as Transaction;
    ctx.assertCurrent();
    const { hash, result: r } = await submit(server, signed, c.label, (h) => ctx.onStep({ phase: "confirmation", step: `${c.label}: waiting for the ledger`, hash: h }));
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      const events = (r.events?.contractEventsXdr ?? []).flat().filter((e) => e.contractId && StrKey.encodeContract(e.contractId.toBytes()) === contracts.vault.address)
        .flatMap((e) => engineBatch(e.body.value.topics, e.body.value.data)?.events ?? []);
      return { hash, ledger: r.ledger, events };
    }
    // The state moved between the preview and the ledger. A failed transaction changes nothing, and simulating again
    // either gives the contract's reason or a transaction that fits the new state.
    if (attempt >= 2) throw Object.assign(new Error(`${c.label} failed on the network and changed nothing. Refresh and try again.`), { hash });
  }
}

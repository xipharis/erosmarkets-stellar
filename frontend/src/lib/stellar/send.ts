// One action from preview to result: simulate it, let the wallet sign exactly that, send it, and wait for the ledger.
import { valueOf, withMargin } from "@eros/stellar-clients/contracts";
import { engineBatch, type EngineEvent } from "@eros/stellar-clients/events";
import { StrKey, TransactionBuilder, rpc, type Transaction, type contract as sdk } from "@stellar/stellar-sdk";
import { contracts } from "@/config/deployment";
import { xlmBalance } from "./account";
import { VALID_SECONDS, prepare, type StellarCall } from "./calls";
import { latestLedger } from "./contracts";
import { NotSent } from "./errors";
import { NETWORK_PASSPHRASE, RPC_URL } from "./network";
import { assertSignedTransaction } from "./signed-transaction";

export type Step = { phase: "preflight" | "signature" | "confirmation"; step: string; hash?: string };
export type SendContext = {
  owner: string;
  sign: (xdr: string) => Promise<string>;
  /** Throws once the wallet that started this sequence is no longer the selected one. */
  assertCurrent: () => void;
  onStep: (s: Step) => void;
};
export type Landed = { hash: string; ledger: number; events: EngineEvent[] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const REFUSED: Record<string, string> = {
  txTooLate: "The signature arrived after the transaction expired. Nothing was sent. Try again and sign within three minutes.",
  txInsufficientBalance: "Not enough test XLM for the network fee. Open your wallet menu and choose Get test XLM.",
  txBadSeq: "Another transaction from this account went first. Nothing was sent. Try again.",
  txInsufficientFee: "The network is busy and asks for a higher fee. Try again in a moment.",
};

async function build(c: StellarCall, ctx: SendContext): Promise<Transaction> {
  const [ledger, xlm] = await Promise.all([latestLedger(), xlmBalance(ctx.owner)]);
  if (Math.abs(Date.now() - Number(ledger.timestamp) * 1000) > 30_000) throw new NotSent("The network's latest ledger is old. Refresh before signing.");
  if (xlm === undefined) throw new NotSent("This account does not exist on testnet yet. Open your wallet menu and choose Get test XLM.");
  await c.validate?.(ledger.number);
  const signTransaction = async () => { throw new Error("Signing happens after the preview."); };
  const p = await prepare(c, { publicKey: ctx.owner, signTransaction });
  if ("classic" in p) return p.classic;
  valueOf(p.contract); // A call the contract would refuse stops here, with the contract's reason.
  const others = p.contract.needsNonInvokerSigningBy();
  if (others.length) throw new NotSent("This action needs another account's signature.");
  const tx = withMargin(p.contract as sdk.AssembledTransaction<unknown>).built!;
  const fee = BigInt(tx.fee);
  if (xlm < fee) throw new NotSent(REFUSED.txInsufficientBalance);
  return tx;
}

/** Ask until the ledger answers. Past its time limit a transaction can no longer be included, so silence is then a no. */
async function result(server: rpc.Server, hash: string) {
  const until = Date.now() + (VALID_SECONDS + 15) * 1000;
  for (;;) {
    const r = await server.getTransaction(hash).catch(() => undefined);
    if (r && r.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return r;
    if (Date.now() > until) {
      if (r) return undefined;
      throw new Error("The network did not answer. Check this transaction in the explorer before retrying.");
    }
    await sleep(1000);
  }
}

export async function sendCall(c: StellarCall, ctx: SendContext): Promise<Landed> {
  const server = new rpc.Server(RPC_URL);
  for (let attempt = 1; ; attempt++) {
    ctx.onStep({ phase: "preflight", step: `Simulating ${c.label}` });
    const tx = await build(c, ctx), unsigned = tx.toXDR();
    ctx.assertCurrent();
    ctx.onStep({ phase: "signature", step: attempt === 1 ? `Confirm ${c.label} in your wallet` : `The market moved before ${c.label} was recorded, so nothing changed. Confirm the updated transaction in your wallet` });
    const signed = TransactionBuilder.fromXDR(assertSignedTransaction(unsigned, await ctx.sign(unsigned), ctx.owner), NETWORK_PASSPHRASE) as Transaction;
    ctx.assertCurrent();
    const hash = Array.from(signed.hash(), (b) => b.toString(16).padStart(2, "0")).join("");
    // From here the transaction may land whatever this page sees, so the hash is shown before the answer arrives.
    ctx.onStep({ phase: "confirmation", step: `${c.label}: waiting for the ledger`, hash });
    for (let tries = 1; ; tries++) {
      const sent = await server.sendTransaction(signed).catch(() => undefined);
      if (sent?.status === "ERROR") {
        const code = sent.errorResult?.result.type ?? "";
        // A repeated send of something already included reports a used sequence number; only the ledger knows.
        if (tries > 1 && code === "txBadSeq") break;
        throw new NotSent(REFUSED[code] ?? `The network refused the transaction (${code || "no reason given"}). Nothing was sent.`);
      }
      if (sent && sent.status !== "TRY_AGAIN_LATER") break;
      if (tries >= 5) { if (sent) throw new NotSent("The network is busy. Nothing was sent. Try again in a moment."); break; }
      await sleep(1500 * tries);
    }
    const r = await result(server, hash);
    if (!r) throw new NotSent(`${c.label} was not included in time, so nothing changed. Try again.`);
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

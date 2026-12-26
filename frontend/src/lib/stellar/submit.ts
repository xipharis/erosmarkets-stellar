// Send a signed transaction and wait until the ledger decides.
import { rpc, type Transaction } from "@stellar/stellar-sdk";
import { VALID_SECONDS } from "./calls";
import { NotSent } from "./errors";

export type Outcome = { hash: string; result: rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const REFUSED: Record<string, string> = {
  txTooLate: "The signature arrived after the transaction expired. Nothing was sent. Try again and sign within three minutes.",
  txInsufficientBalance: "Not enough test XLM for the network fee. Open your wallet menu and choose Get test XLM.",
  txBadSeq: "Another transaction from this account went first. Nothing was sent. Try again.",
  txInsufficientFee: "The network is busy and asks for a higher fee. Try again in a moment.",
};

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

export async function submit(server: rpc.Server, signed: Transaction, label: string, onHash: (hash: string) => void = () => {}): Promise<Outcome> {
  const hash = Array.from(signed.hash(), (b) => b.toString(16).padStart(2, "0")).join("");
  // From here the transaction may land whatever this page sees, so the hash is shown before the answer arrives.
  onHash(hash);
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
  if (!r) throw new NotSent(`${label} was not included in time, so nothing changed. Try again.`);
  return { hash, result: r };
}

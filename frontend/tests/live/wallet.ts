// A throwaway testnet account that signs whatever the app prepares, in place of a wallet popup.
import { after } from "node:test";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { markets } from "@/config/deployment";
import type { StellarCall } from "@/lib/stellar/calls";
import { NETWORK_PASSPHRASE } from "@/lib/stellar/network";
import { sendCall } from "@/lib/stellar/send";

const market = process.env.EROS_MARKET ? markets.find((m) => m.stellar.slug === process.env.EROS_MARKET) : markets[0];
if (!market) throw new Error("EROS_MARKET names no market of this deployment.");
export const engine = market.engine;
export const usd = (n: number) => BigInt(Math.round(n * 1e6));

export function testWallet() {
  const key = Keypair.random(), me = key.publicKey(), log: string[] = [];
  const sign = async (xdr: string) => { const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE); tx.sign(key); return tx.toXDR(); };
  after(() => console.log(`account ${me}\n${log.join("\n")}`));
  return { me, send: async (c: StellarCall) => {
    const r = await sendCall(c, { owner: me, sign, assertCurrent: () => {}, onStep: () => {} });
    log.push(`${c.label}: ${r.hash}`);
    return r;
  } };
}

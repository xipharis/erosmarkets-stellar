// Throwaway testnet accounts that sign whatever the app prepares, in place of a wallet popup.
import { after } from "node:test";
import { Keypair, Transaction, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { MemoryStorage } from "smart-account-kit";
import { markets } from "@/config/deployment";
import type { StellarCall } from "@/lib/stellar/calls";
import { NETWORK_PASSPHRASE, RPC_URL } from "@/lib/stellar/network";
import { PasskeyAccounts } from "@/lib/stellar/passkey/accounts";
import { FeePayer } from "@/lib/stellar/passkey/fee-payer";
import { PasskeyModule } from "@/lib/stellar/passkey/wallet";
import { sendCall } from "@/lib/stellar/send";
import { ORIGIN, RP_ID, SoftwarePasskey } from "../support/authenticator";

const market = process.env.EROS_MARKET ? markets.find((m) => m.stellar.slug === process.env.EROS_MARKET) : markets[0];
if (!market) throw new Error("EROS_MARKET names no market of this deployment.");
export const engine = market.engine;
export const usd = (n: number) => BigInt(Math.round(n * 1e6));

export function testWallet() {
  const key = Keypair.random(), me = key.publicKey(), log: string[] = [];
  const sign = async (xdr: string) => { const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE); tx.sign(key); return tx.toXDR(); };
  after(() => console.log(`account ${me}\n${log.join("\n")}`));
  return { me, send: async (c: StellarCall) => {
    const r = await sendCall(c, { owner: me, payer: me, sign, assertCurrent: () => {}, onStep: () => {} });
    log.push(`${c.label}: ${r.hash}`);
    return r;
  } };
}

/** What one transaction may use, read from the network's own settings. */
export async function networkLimits() {
  const ids = ["configSettingContractComputeV0", "configSettingContractLedgerCostV0", "configSettingContractLedgerCostExtV0", "configSettingContractBandwidthV0"] as const;
  const { entries } = await new rpc.Server(RPC_URL).getLedgerEntries(...ids.map((id) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: xdr.ConfigSettingId[id] }))));
  const all = Object.assign({}, ...entries.map((e) => (e.val as unknown as { value: { value: object } }).value.value)) as Record<string, number | bigint>;
  return { instructions: Number(all.txMaxInstructions), diskRead: all.txMaxDiskReadBytes as number, write: all.txMaxWriteBytes as number, txBytes: all.txMaxSizeBytes as number, entries: all.txMaxFootprintEntries as number, writes: all.txMaxWriteLedgerEntries as number };
}

/** What a signed transaction reserves, which is what the network holds against its limits. `measured` is before `withMargin` added room. */
function resources(label: string, xdr: string) {
  const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE) as Transaction, envelope = tx.toEnvelope();
  const ext = envelope.type === "envelopeTypeTx" ? envelope.value.tx.ext : undefined;
  if (ext?.type !== "sorobanData") return undefined;
  const r = ext.value.resources, { readOnly, readWrite } = r.footprint;
  return { action: label, measured: Math.round((r.instructions - 5_000_000) / 1.3), instructions: r.instructions, diskRead: r.diskReadBytes, write: r.writeBytes,
    txBytes: Buffer.from(xdr, "base64").length, entries: readOnly.length + readWrite.length, writes: readWrite.length };
}

/** A passkey account driven through the app's own wallet module; only the device and the browser storage are stand-ins. */
export function passkeyWallet(device = new SoftwarePasskey()) {
  const kept = new Map<string, string>(), payer = new FeePayer(() => ({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } }));
  const accounts = new PasskeyAccounts(payer, { storage: new MemoryStorage(), webAuthn: device, rpId: RP_ID, allowedOrigins: [ORIGIN] });
  const wallet = new PasskeyModule(async () => accounts, { connect: (_, act) => act({ kind: "create" }, () => {}), retry: async () => false }, payer, async () => true);
  const log: string[] = [], used: NonNullable<ReturnType<typeof resources>>[] = [];
  after(() => { console.log(log.join("\n")); console.table(used); });
  return { accounts, device, payer, used, connect: async () => { const { address } = await wallet.getAddress(); log.push(`account ${address}, fees paid by ${await payer.ready()}`); return address; },
    send: async (owner: string, c: StellarCall) => {
      const sign = async (xdr: string) => {
        const { signedTxXdr } = await wallet.signTransaction(xdr, { networkPassphrase: NETWORK_PASSPHRASE, address: owner }), row = resources(c.label, signedTxXdr);
        if (row) used.push(row);
        return signedTxXdr;
      };
      const r = await sendCall(c, { owner, payer: await payer.ready(), sign, assertCurrent: () => {}, onStep: () => {} });
      log.push(`${c.label}: ${r.hash}`);
      return r;
    } };
}

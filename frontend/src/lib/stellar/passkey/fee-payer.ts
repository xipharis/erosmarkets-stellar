import { Keypair, type Transaction } from "@stellar/stellar-sdk";
import { requestTestXlm, xlmBalance } from "../account";

const STORAGE_KEY = "eros:passkey-fee-payer:v1";
/** Enough for the largest test USDC purchase and many trades. Below it, a new free account takes over. */
const FLOOR_STROOPS = 4_000n * 10_000_000n;
type Store = Pick<Storage, "getItem" | "setItem">;

/**
 * A contract account cannot send a transaction, so a throwaway testnet account in this browser does: it pays the fee and
 * lends its sequence number. It is not a signer of the passkey account, so it can never move that account's money.
 */
export class FeePayer {
  constructor(private readonly store: () => Store = () => window.localStorage, private readonly fund: (address: string) => Promise<void> = requestTestXlm,
    private readonly balance: (address: string) => Promise<bigint | undefined> = xlmBalance) {}

  private saved(): Keypair | undefined {
    const secret = this.store().getItem(STORAGE_KEY);
    return secret ? Keypair.fromSecret(secret) : undefined;
  }

  private funding: Promise<string> | undefined;
  /** The address to send from, funded by Friendbot when it is new or running low. Callers at the same time share one answer. */
  ready = (): Promise<string> => this.funding ??= this.prepare().finally(() => { this.funding = undefined; });

  private async prepare(): Promise<string> {
    const saved = this.saved();
    if (saved && (await this.balance(saved.publicKey()) ?? 0n) >= FLOOR_STROOPS) return saved.publicKey();
    const fresh = Keypair.random();
    await this.fund(fresh.publicKey());
    this.store().setItem(STORAGE_KEY, fresh.secret());
    return fresh.publicKey();
  }

  sign(tx: Transaction): string {
    const key = this.saved();
    if (!key || tx.source !== key.publicKey()) throw new Error("The fee account changed. Nothing was sent. Try again.");
    tx.sign(key);
    return tx.toXDR();
  }
}
export const feePayer = new FeePayer();

import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import type { ModuleInterface } from "@creit-tech/stellar-wallets-kit/types";
import { FRIENDBOT_URL, NETWORK_PASSPHRASE } from "./network";
import { confirmed, signingPrompts, type ConfirmSigning } from "./signing-prompt";

export const TEST_WALLET_ID = "eros-test-wallet";
const STORAGE_KEY = "eros:testnet-wallet:v1";
const ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#FF5A36"/><path d="M9 9h14v3.6H13v1.7h8v3.4h-8v1.7h10V23H9z" fill="#000"/></svg>')}`;

type Store = Pick<Storage, "getItem" | "setItem">;
type Fund = (address: string) => Promise<void>;

async function friendbot(address: string) {
  const r = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(address)}`);
  // Friendbot answers 400 when the account already exists, which is what we need.
  if (!r.ok && r.status !== 400) throw new Error("The testnet faucet could not create the account. Try again in a minute.");
}

/**
 * A throwaway account kept in this browser, so the app can be tried without installing a wallet. The key is stored
 * unencrypted: it refuses to sign for any network except testnet, where nothing has value. Every signature needs the
 * user's yes first.
 */
export class TestWalletModule implements ModuleInterface {
  moduleType = "HOT_WALLET" as ModuleInterface["moduleType"];
  productId = TEST_WALLET_ID;
  productName = "Test wallet (no install)";
  productUrl = "https://developers.stellar.org/docs/networks#friendbot";
  productIcon = ICON;

  constructor(private readonly store: () => Store = () => window.localStorage, private readonly fund: Fund = friendbot, private readonly confirm: ConfirmSigning = signingPrompts.ask) {}

  async isAvailable() { return true; }

  private saved(): Keypair | undefined {
    const secret = this.store().getItem(STORAGE_KEY);
    return secret ? Keypair.fromSecret(secret) : undefined;
  }

  async getAddress() {
    let key = this.saved();
    if (!key) {
      key = Keypair.random();
      await this.fund(key.publicKey());
      this.store().setItem(STORAGE_KEY, key.secret());
    }
    return { address: key.publicKey() };
  }

  async signTransaction(xdr: string, opts?: { networkPassphrase?: string; address?: string }) {
    if (opts?.networkPassphrase !== NETWORK_PASSPHRASE) throw new Error("The test wallet only signs for Stellar testnet.");
    const key = this.saved();
    if (!key || (opts.address && opts.address !== key.publicKey())) throw new Error("This account is not in the test wallet. Connect again.");
    await confirmed(xdr, key.publicKey(), this.confirm);
    const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE);
    tx.sign(key);
    return { signedTxXdr: tx.toXDR(), signerAddress: key.publicKey() };
  }

  async signAuthEntry(): Promise<never> { throw new Error("The test wallet does not sign separate authorizations."); }
  async signMessage(): Promise<never> { throw new Error("The test wallet does not sign messages."); }
  async getNetwork() { return { network: "TESTNET", networkPassphrase: NETWORK_PASSPHRASE }; }
}

/** The secret key, for moving the account into a real wallet. Only the user's own click should reveal it. */
export function testWalletSecret(store: Store = window.localStorage) { return store.getItem(STORAGE_KEY) ?? undefined; }

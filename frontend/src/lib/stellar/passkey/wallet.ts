import { assembleWithMargin, refusal } from "@eros/stellar-clients/contracts";
import { StrKey, Transaction, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import type { ModuleInterface } from "@creit-tech/stellar-wallets-kit/types";
import { latestLedger } from "../contracts";
import { NETWORK_PASSPHRASE, RPC_URL } from "../network";
import { confirmed, signingPrompts, type ConfirmSigning } from "../signing-prompt";
import type { PasskeyAccounts } from "./accounts";
import { authorizeWith, calledContract, invocation } from "./auth-entries";
import { feePayer, type FeePayer } from "./fee-payer";
import { DISMISSED, passkeyPrompts, wasDismissed, type PasskeyPrompts } from "./prompts";

export const PASSKEY_WALLET_ID = "eros-passkey";
const ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#fff"/><g fill="none" stroke="#000" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12.5" cy="11.5" r="4.3"/><path d="M5.5 25c0-4.4 3-7 7-7 1.4 0 2.6.3 3.7.9"/><circle cx="22.5" cy="16.5" r="3.3"/><path d="M22.5 19.8V26l2-1.8"/></g></svg>')}`;

type Accounts = Pick<PasskeyAccounts, "saved" | "open" | "find" | "create" | "authorize">;
let loaded: Promise<PasskeyAccounts> | undefined;
// The kit is large and only passkey users need it.
const load = () => loaded ??= import("./accounts").then((m) => new m.PasskeyAccounts()).catch((e) => { loaded = undefined; throw e; });

/**
 * Sign in with a face, a fingerprint or a device PIN. The account is a contract that obeys one passkey. The passkey signs
 * the action itself; the fee account in this browser wraps and sends it. Both sign only after the user's yes.
 */
export class PasskeyModule implements ModuleInterface {
  moduleType = "HOT_WALLET" as ModuleInterface["moduleType"];
  productId = PASSKEY_WALLET_ID;
  productName = "Passkey (Face ID, touch)";
  productUrl = "https://passkeys.dev/device-support/";
  productIcon = ICON;

  constructor(private readonly accounts: () => Promise<Accounts> = load, private readonly prompts: PasskeyPrompts = passkeyPrompts, private readonly payer: FeePayer = feePayer,
    private readonly confirm: ConfirmSigning = signingPrompts.ask) {}

  async isAvailable() { return typeof window !== "undefined" && window.isSecureContext && "PublicKeyCredential" in window; }

  async getAddress() {
    const accounts = await this.accounts();
    const address = await this.prompts.connect(await accounts.saved(), (choice, onStep) =>
      choice.kind === "open" ? accounts.open(choice.address) : choice.kind === "find" ? accounts.find() : accounts.create(onStep));
    if (!address) throw new Error(DISMISSED);
    return { address };
  }

  async signTransaction(xdr: string, opts?: { networkPassphrase?: string; address?: string }) {
    if (opts?.networkPassphrase !== NETWORK_PASSPHRASE) throw new Error("Passkey accounts only sign for Stellar testnet.");
    const owner = opts.address, tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE);
    if (!owner || !StrKey.isValidContract(owner)) throw new Error("Connect a passkey account before continuing.");
    if (!(tx instanceof Transaction)) throw new Error("A passkey only signs a single contract call.");
    await confirmed(xdr, owner, this.confirm);
    // Without a contract call this is the fee account's own business, such as buying test USDC.
    return { signedTxXdr: this.payer.sign(invocation(tx) ? await this.authorized(tx, owner) : tx), signerAddress: owner };
  }

  private async authorized(tx: Transaction, owner: string): Promise<Transaction> {
    const accounts = await this.accounts(), { number } = await latestLedger();
    const signed = await authorizeWith(tx, owner, Number(number), (entry) => this.prompted(() => accounts.authorize(owner, entry)));
    // Checking the signature costs compute the first simulation could not see, so measure again with it in place.
    const sim = await new rpc.Server(RPC_URL).simulateTransaction(signed);
    if (!rpc.Api.isSimulationSuccess(sim)) throw refusal(calledContract(signed), sim.error);
    return assembleWithMargin(signed, sim);
  }

  /** A closed prompt can be opened again. The click also satisfies browsers that show a prompt only in answer to one. */
  private async prompted<T>(ask: () => Promise<T>): Promise<T> {
    for (;;) {
      try { return await ask(); }
      catch (e) {
        if (!wasDismissed(e)) throw e;
        if (!await this.prompts.retry()) throw new Error(DISMISSED);
      }
    }
  }

  async signAuthEntry(): Promise<never> { throw new Error("Passkey accounts only sign actions made in this app."); }
  async signMessage(): Promise<never> { throw new Error("Passkey accounts do not sign messages."); }
  async getNetwork() { return { network: "TESTNET", networkPassphrase: NETWORK_PASSPHRASE }; }
}

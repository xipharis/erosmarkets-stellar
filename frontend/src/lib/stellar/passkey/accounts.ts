// Passkey accounts: OpenZeppelin smart accounts, driven through smart-account-kit. The kit makes and checks passkey
// signatures; this file decides how an account is created without a server, and which failures a person sees.
import { assembleWithMargin, refusal } from "@eros/stellar-clients/contracts";
import { Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { IndexedDBStorage, SmartAccountKit, WalletProvenanceError, type SmartAccountConfig, type StorageAdapter } from "smart-account-kit";
import { VALID_SECONDS, callOptions } from "../calls";
import { runningCode } from "../deployment-check";
import { NotSent } from "../errors";
import { NETWORK_PASSPHRASE, RPC_URL } from "../network";
import { submit } from "../submit";
import { ACCOUNT_WASM, VERIFIER } from "./config";
import { withDiscovery } from "./discovery";
import { feePayer, type FeePayer } from "./fee-payer";

type Entry = xdr.SorobanAuthorizationEntry;
/** The rule a new account starts with: its one passkey may authorize anything. */
const DEFAULT_RULE = 0;
const calls = (i: xdr.SorobanAuthorizedInvocation): number => 1 + i.subInvocations.reduce((n, s) => n + calls(s), 0);
class NoAccount extends Error { override message = "There is no testnet account for this passkey. Create a new account."; }

export class PasskeyAccounts {
  private readonly kit: SmartAccountKit;
  private readonly storage: StorageAdapter;

  constructor(private readonly payer: FeePayer = feePayer, options: Pick<SmartAccountConfig, "storage" | "webAuthn" | "rpId" | "allowedOrigins"> = {}) {
    this.storage = options.storage ?? new IndexedDBStorage();
    this.kit = new SmartAccountKit({ rpcUrl: RPC_URL, networkPassphrase: NETWORK_PASSPHRASE, accountWasmHash: ACCOUNT_WASM, webauthnVerifierAddress: VERIFIER.address, rpName: "Eros Markets", ...options, storage: withDiscovery(this.storage, () => this.kit.indexer) });
  }

  /** Accounts made or opened in this browser, last used first. */
  async saved(): Promise<string[]> {
    const used = (c: { lastUsedAt?: number; createdAt: number }) => c.lastUsedAt ?? c.createdAt;
    const all = (await this.storage.getAll()).filter((c) => c.deploymentStatus === "deployed").sort((a, b) => used(b) - used(a));
    return [...new Set(all.map((c) => c.contractId))];
  }

  /** Select an account this browser knows. The kit checks its creation, code and signer on chain; no prompt is shown. */
  async open(address: string): Promise<string> {
    if (this.kit.contractId === address) return address;
    const [known] = await this.storage.getByContract(address);
    if (!known) throw new Error("This passkey account is not known in this browser. Connect again and choose Use a passkey I already have.");
    return this.connect({ credentialId: known.credentialId, contractId: address });
  }

  /** Let the user pick any passkey for this site, including one synced from another device, and find its account. */
  find = (): Promise<string> => this.connect({ fresh: true });

  private async connect(how: { fresh: true } | { credentialId: string; contractId?: string }): Promise<string> {
    try { return (await this.kit.connectWallet(how))!.contractId; }
    catch (e) {
      if (/not found on-chain/.test((e as Error).message)) throw new NoAccount();
      if (e instanceof WalletProvenanceError) throw new Error("The account behind this passkey could not be confirmed. Try again in a minute, or use the browser where you created it.");
      throw e;
    }
  }

  async create(onStep: (step: string) => void = () => {}): Promise<string> {
    // Runs beside the passkey prompt, which has to open while the browser still remembers the click.
    const ready = Promise.all([this.payer.ready(), this.verifierUnchanged()]);
    ready.catch(() => {}); // Reported below, after the prompt.
    onStep("Follow your device's prompt to create the passkey");
    const { credentialId, contractId, relayerPayload } = await this.prepare();
    const [source] = await ready;
    if (relayerPayload) {
      onStep("Creating your account on Stellar testnet");
      const server = new rpc.Server(RPC_URL);
      const unsigned = new TransactionBuilder(await server.getAccount(source), { fee: callOptions.fee, networkPassphrase: NETWORK_PASSPHRASE }).setTimeout(VALID_SECONDS)
        .addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.fromXDR(relayerPayload.func, "base64"), auth: relayerPayload.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64")) })).build();
      const sim = await server.simulateTransaction(unsigned);
      if (!rpc.Api.isSimulationSuccess(sim)) throw refusal(contractId, sim.error);
      const signed = assembleWithMargin(unsigned, sim);
      this.payer.sign(signed);
      const { hash, result } = await submit(server, signed, "Creating the account");
      if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new NotSent("The network did not create the account. Try again; your passkey is kept.");
      await this.storage.update(credentialId, { deploymentStatus: "deployed", creationTransactionHash: hash, creationLedger: result.ledger });
    }
    return this.connect({ credentialId, contractId });
  }

  /** A new passkey, or one whose account was never finished: creating a second passkey would leave a dead one behind. */
  private async prepare(): Promise<{ credentialId: string; contractId: string; relayerPayload?: { func: string; auth: string[] } }> {
    const [unfinished] = await this.kit.credentials.getPending();
    if (!unfinished) return this.kit.createWallet("Eros Markets", "Eros testnet account", { authenticatorSelection: { residentKey: "required" } });
    const { credentialId } = unfinished;
    try { return { credentialId, contractId: await this.connect({ credentialId }) }; }
    catch (e) { if (!(e instanceof NoAccount)) throw e; }
    return { credentialId, ...await this.kit.credentials.deploy(credentialId) };
  }

  private async verifierUnchanged() {
    if ((await runningCode([VERIFIER.address])).get(VERIFIER.address) !== VERIFIER.wasm) throw new Error("The passkey verifier on testnet does not run the reviewed code. No account was created.");
  }

  /** Ask the passkey to sign one entry, for the ledger already written in it. */
  async authorize(address: string, entry: Entry): Promise<Entry> {
    await this.open(address);
    return this.kit.signAuthEntry(entry, { contextRuleIds: Array<number>(calls(entry.rootInvocation)).fill(DEFAULT_RULE) });
  }
}

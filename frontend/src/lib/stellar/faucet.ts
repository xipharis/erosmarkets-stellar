// Test USDC. Circle issues it on testnet; the network's own exchange sells it for free test XLM, so no faucet of ours is needed.
import { Address, Asset, BASE_FEE, Contract, Operation, TransactionBuilder, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { assembleWithMargin, refusal } from "@eros/stellar-clients/contracts";
import { USDC, USDC_CONTRACT } from "@eros/stellar-clients/network";
import { deployment } from "@/config/deployment";
import { formatXlm, isContractAccount, xlmBalance } from "./account";
import { VALID_SECONDS, callOptions, type StellarCall } from "./calls";
import { rpcCall } from "./contracts";
import { NotSent } from "./errors";
import { HORIZON_URL, NETWORK_PASSPHRASE, RPC_URL } from "./network";

/** XLM that has to stay in the account: its own reserve, the USDC trustline, and fees for the trades that follow. */
const KEEP_STROOPS = 100n * 10_000_000n;
const stroops = (s: string) => { const [i, f = ""] = s.split("."); return BigInt(i) * 10_000_000n + BigInt(f.padEnd(7, "0")); };

async function priceFor(usdc: string): Promise<bigint> {
  const q = new URLSearchParams({ source_assets: "native", destination_asset_type: "credit_alphanum4", destination_asset_code: USDC.getCode(), destination_asset_issuer: USDC.getIssuer()!, destination_amount: usdc });
  const r = await fetch(`${HORIZON_URL}/paths/strict-receive?${q}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new NotSent("The testnet exchange did not answer. Try again in a moment.");
  const direct = ((await r.json()) as { _embedded: { records: { source_amount: string; path: unknown[] }[] } })._embedded.records.filter((x) => !x.path.length).map((x) => stroops(x.source_amount));
  if (!direct.length) throw new NotSent("Nobody is selling test USDC for XLM on the testnet exchange right now.");
  return direct.reduce((a, b) => a < b ? a : b);
}

/** Open the USDC trustline and buy an exact amount, spending at most 2% more XLM than quoted. */
export const buyTestUsdc = (whole: number): StellarCall => ({ address: deployment.risk.collateralToken, functionName: "buyTestUsdc", label: `get ${whole.toLocaleString()} USDC`, build: async (by) => {
  const server = new rpc.Server(RPC_URL), usdc = `${whole}`;
  const [account, price, have, fees] = await Promise.all([server.getAccount(by.publicKey), priceFor(usdc), xlmBalance(by.publicKey), rpcCall<{ inclusionFee: { p90: string } }>("getFeeStats").catch(() => undefined)]);
  const most = price * 102n / 100n;
  if ((have ?? 0n) < most + KEEP_STROOPS) throw new NotSent(`This costs about ${formatXlm(price)}, and some XLM must stay in the account for fees.`);
  const fee = Math.min(100_000, Math.max(Number(BASE_FEE) * 10, Number(fees?.inclusionFee.p90 ?? 0) * 2));
  return { classic: new TransactionBuilder(account, { fee: String(fee), networkPassphrase: NETWORK_PASSPHRASE }).setTimeout(VALID_SECONDS).addOperation(Operation.changeTrust({ asset: USDC }))
    .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: `${most / 10_000_000n}.${(most % 10_000_000n).toString().padStart(7, "0")}`, destination: by.publicKey, destAsset: USDC, destAmount: usdc, path: [] })).build() };
} });

/**
 * The exchange pays out only to ordinary accounts, so a passkey account's fee account buys the USDC and hands it over.
 * It hands over everything it holds: if this step is interrupted, the next purchase delivers both.
 */
const deliverTestUsdc: StellarCall = { address: deployment.risk.collateralToken, functionName: "deliverTestUsdc", label: "deliver the USDC", build: async (by) => {
  const server = new rpc.Server(RPC_URL), [source, held] = await Promise.all([server.getAccount(by.publicKey), server.getAssetBalance(by.publicKey, USDC, NETWORK_PASSPHRASE)]);
  const move = new Contract(USDC_CONTRACT).call("transfer", Address.fromString(by.publicKey).toScVal(), Address.fromString(by.owner).toScVal(), nativeToScVal(BigInt(held.balanceEntry?.amount ?? 0), { type: "i128" }));
  const tx = new TransactionBuilder(source, { fee: callOptions.fee, networkPassphrase: NETWORK_PASSPHRASE }).setTimeout(VALID_SECONDS).addOperation(move).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw refusal(USDC_CONTRACT, sim.error);
  return { classic: assembleWithMargin(tx, sim) };
} };

/** Every step of getting test USDC into `owner`'s hands, for one click. */
export const getTestUsdc = (owner: string, whole: number): StellarCall[] => isContractAccount(owner) ? [buyTestUsdc(whole), deliverTestUsdc] : [buyTestUsdc(whole)];

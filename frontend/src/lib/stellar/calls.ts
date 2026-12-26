// What each named action is on chain. Every call authorizes one owner.
import type { Transaction, contract as sdk } from "@stellar/stellar-sdk";
import type { Signer } from "@eros/stellar-clients/contracts";
import { contracts, deployment, marketByEngine } from "@/config/deployment";
import { contract, marketId } from "./contracts";
import type { PlaceOrder } from "./trader-sdk";

/** Who acts. `publicKey` sends the transaction; it is the owner too, except for a contract account, which cannot send one. */
export type Party = Signer & { owner: string };
export type Prepared = { contract: sdk.AssembledTransaction<unknown> } | { classic: Transaction };
export type StellarCall = {
  address: string; functionName: string; args?: readonly unknown[]; label: string; account?: string; networkId?: number;
  /** Runs against the newest ledger just before signing; throws to stop the sequence. */
  validate?: (ledger: bigint) => Promise<void>;
  /** For actions with no name below: AXIS orders, oracle steps, buying test USDC. */
  build?: (by: Party) => Promise<Prepared>;
};
/** Time to review and sign. After it the network refuses the transaction, so an unseen result is then a definite no. */
export const VALID_SECONDS = 180;
export const callOptions = { fee: "10000", timeoutInSeconds: VALID_SECONDS };

type Tx = Promise<sdk.AssembledTransaction<unknown>>;
export function prepare(c: StellarCall, by: Party): Promise<Prepared> {
  if (c.build) return c.build(by);
  const tx = named(c, by);
  if (!tx) return Promise.reject(new Error(`Not available on Stellar: ${c.functionName}`));
  return tx.then((t) => ({ contract: t }));
}
function named(c: StellarCall, by: Party): Tx | undefined {
  const { owner } = by, args = c.args ?? [], atoms = (i: number) => BigInt(args[i] as bigint), o = callOptions;
  const vault = contract("vault", by), account = contract("account", by), trade = contract("trade", by);
  if (c.address === deployment.risk.collateralVault) switch (c.functionName) {
    case "deposit": return vault.deposit({ owner, atoms: atoms(0) }, o);
    case "withdraw": return vault.withdraw({ owner, atoms: atoms(0) }, o);
    case "claim": return account.claim({ ...marketId(String(args[0])), owner: String(args[1]) }, o);
    case "allocate": {
      const to = { owner, ...marketId(String(args[0])), atoms: atoms(1) };
      return args[2] === true ? account.allocate_reserve(to, o) : account.allocate(to, o);
    }
  }
  if (!marketByEngine(c.address)) return undefined;
  const m = marketId(c.address), page = 32n;
  const engine = contract("engine", by);
  switch (c.functionName) {
    case "placeOrder": {
      const p = args[0] as PlaceOrder;
      return trade.place_order({ owner, ...m, order: { kind: p.kind, is_buy: p.isBuy, reduce_only: p.reduceOnly, tick: p.tick, size: p.size, max_fills: p.maxFills, expiry_ledger: Number(p.expiryBlock) } }, o);
    }
    case "cancel": return trade.cancel({ owner, ...m, order_id: Number(args[0]) }, o);
    case "cancelAll": return trade.cancel_all({ owner, ...m }, o);
    case "release": return account.release({ owner, ...m, atoms: atoms(0) }, o);
    case "materializeScheduledHalt": return engine.materialize_scheduled_halt(m, o);
    case "captureInvalidPrice": return engine.capture_invalid_price(m, o);
    case "prepareSnapshotChunk": return engine.prepare_snapshot_chunk({ ...m, max_accounts: page }, o);
    case "preparePayoutChunk": return engine.prepare_payout_chunk({ ...m, max_accounts: page }, o);
    case "finishPreparation": return engine.finish_preparation(m, o);
    case "samplePerp": return account.sample_perp(m, o);
    case "withdrawKeeper": return account.withdraw_keeper({ keeper: owner, ...m }, o);
    case "liquidate": return contract("keeper", by).liquidate({ keeper: owner, ...m, trader: Number(args[0]), max_lots: atoms(1), max_examinations: Number(args[2]), partner: Number(args[3]) }, o);
    case "reserveNotice": return account.reserve_notice({ owner, ...m }, o);
    case "redeemReserve": return account.redeem_reserve({ owner, ...m }, o);
  }
}
/** A vault deposit carries its own authorization on Stellar; there is nothing to approve first. */
export const isApproval = (c: StellarCall) => c.functionName === "approve" && !c.build;
export const contractName = (address: string) => Object.entries(contracts).find(([, c]) => c.address === address)?.[0];

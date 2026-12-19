// The Stellar build's `@/lib/public-client`. Shared modules ask for market reads by the engine function's name; each is
// answered here by the contract view with the same meaning. RPC serves only the newest ledger, so a `blockNumber` is the
// oldest ledger a caller accepts. Anything not listed fails by name instead of returning an invented value.
import { chain } from "@/config/chain";
import { deployment, marketByEngine } from "@/config/deployment";
import { xlmBalance } from "./account";
import { contract, latestLedger, ledgerAt, marketId, readNow, usdcAtoms } from "./contracts";
import { shape, type Shaped } from "./read-shape";
import { usableRelease } from "./market-snapshot";

type Lens = ReturnType<typeof lens>;
type Simulated = Awaited<Parameters<typeof readNow>[0]>;
type View<K extends keyof Lens> = Lens[K] extends (...args: never[]) => Promise<infer Tx extends Simulated>
  ? Awaited<ReturnType<typeof readNow<Tx>>> : never;
type Results = {
  participantId: number;
  previewOrder: Shaped<View<"preview_order">>;
  previewRelease: View<"preview_release">;
  previewAccount: Shaped<View<"preview_account">> & { usableReleaseAtoms: bigint };
  accountRiskView: Shaped<View<"account_risk">>;
  marketRiskView: Shaped<View<"market_risk">>;
  getSettlementStatus: Shaped<View<"settlement">>;
  active: boolean; halted: boolean; work: number; maxFills: number;
  balanceOf: bigint; freeAtoms: bigint; claimableAtoms: bigint;
  account: { value: { lots: bigint }; positionVersion: bigint };
  collateralVault: string; listing: { token: string }; token: string; decimals: number; symbol: string;
  reserveVault: string; holderCount: bigint; totalShares: bigint;
  shares: bigint; noticedShares: bigint; noticeAt: bigint; preparedAtoms: bigint; maxRedeem: bigint;
};
type Read = { address: string; functionName: keyof Results; args?: readonly unknown[]; blockNumber?: bigint };
const unsupported = (what: string) => new Error(`Not available on Stellar: ${what}`);
const lens = () => contract("lens");

async function engineRead({ address: engine, functionName: fn, args = [], blockNumber: min }: Read): Promise<unknown> {
  const id = marketId(engine), trader = Number(args[0]);
  switch (fn) {
    case "participantId": return readNow(lens().trader_id({ ...id, owner: String(args[0]) }), min);
    case "previewOrder": return shape(await readNow(lens().preview_order({ ...id, trader, is_buy: args[1] === 0, limit_tick: Number(args[2]), lots: BigInt(args[3] as bigint), reduce_only: args[4] === true }), min));
    case "previewRelease": return readNow(lens().preview_release({ ...id, trader, atoms: BigInt(args[1] as bigint) }), min);
    case "previewAccount": {
      const preview = await readNow(lens().preview_account({ ...id, trader }), min);
      return { ...shape(preview), usableReleaseAtoms: await usableRelease(engine, trader) };
    }
    case "accountRiskView": return shape(await readNow(lens().account_risk({ ...id, trader }), min));
    case "marketRiskView": return shape(await readNow(lens().market_risk(id), min));
    case "getSettlementStatus": return shape(await readNow(lens().settlement(id), min));
    case "claimableAtoms": return readNow(lens().claimable({ ...id, owner: String(args[0]) }), min);
    case "active": case "work": case "maxFills": {
      const s = await readNow(lens().market_state(id), min);
      return fn === "active" ? s.active : fn === "work" ? s.work : s.max_fills;
    }
    case "halted": return (await readNow(lens().settlement(id), min)).halted;
  }
  throw unsupported(fn);
}

function readContract<K extends keyof Results>(p: Read & { functionName: K }): Promise<Results[K]>;
async function readContract(p: Read): Promise<unknown> {
  const owner = p.args?.[0];
  if (p.address === deployment.risk.collateralVault && p.functionName === "freeAtoms" && typeof owner === "string") return (await readNow(contract("vault").balance({ owner }), p.blockNumber)).free_atoms;
  if (p.address === deployment.risk.collateralToken && p.functionName === "balanceOf" && typeof owner === "string") return usdcAtoms(owner);
  if (marketByEngine(p.address)) return engineRead(p);
  throw unsupported(`${p.functionName} on ${p.address}`);
}

type Batch<T extends readonly Read[]> = { contracts: T; blockNumber?: bigint };
type Result<R extends Read> = Results[R["functionName"]];
type Settled<T> = { status: "success"; result: T } | { status: "failure"; error: unknown };
function readMany<const T extends readonly Read[]>(p: Batch<T> & { allowFailure: false }): Promise<{ [I in keyof T]: Result<T[I]> }>;
function readMany<const T extends readonly Read[]>(p: Batch<T> & { allowFailure?: true }): Promise<{ [I in keyof T]: Settled<Result<T[I]>> }>;
async function readMany({ contracts, allowFailure = true, blockNumber }: Batch<readonly Read[]> & { allowFailure?: boolean }): Promise<readonly unknown[]> {
  const reads = contracts.map((c) => readContract({ ...c, blockNumber }));
  if (!allowFailure) return Promise.all(reads);
  return (await Promise.allSettled(reads)).map((r) => r.status === "fulfilled" ? { status: "success", result: r.value } : { status: "failure", error: r.reason });
}

export const client = {
  readContract,
  readMany,
  getBlock: (request: { blockNumber?: bigint; blockTag?: "finalized" } = {}) =>
    request.blockNumber === undefined ? latestLedger() : ledgerAt(request.blockNumber),
  getBlockNumber: async () => (await latestLedger()).number,
  getChainId: async () => chain.id,
  getBalance: async ({ address }: { address: string }) => await xlmBalance(address) ?? 0n,
  // The confirmation page must fail closed when receipt reads are unavailable.
  waitForTransactionReceipt(): never { throw unsupported("waitForTransactionReceipt"); },
  getTransactionReceipt(): never { throw unsupported("getTransactionReceipt"); },
};

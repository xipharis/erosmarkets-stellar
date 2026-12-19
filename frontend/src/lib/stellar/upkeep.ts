// Work anyone may do for a market: hourly accounting, settlement and liquidation. The contracts decide what is due, so each
// action is offered only when simulating it right now succeeds and would change something.
import { valueOf, type Signer } from "@eros/stellar-clients/contracts";
import { contracts } from "@/config/deployment";
import { callOptions as o, type StellarCall } from "./calls";
import { contract, marketId, readAt, readNow } from "./contracts";
import type { MarketSnapshot } from "./market-snapshot";

const PAGE = 32n;
type Call = StellarCall & { build: NonNullable<StellarCall["build"]> };
const call = (functionName: string, label: string, target: keyof typeof contracts, build: (by: Signer) => Promise<unknown>): Call =>
  ({ address: contracts[target].address, functionName, label, build: async (by) => ({ contract: await build(by) as never }) });
const reader = { publicKey: undefined as unknown as string, signTransaction: undefined as unknown as Signer["signTransaction"] };

/** Would this do anything now? A refused call and one that answers "nothing to do" both mean no. */
async function works(c: Call): Promise<boolean> {
  try {
    const p = await c.build(reader);
    return "contract" in p && valueOf(p.contract) !== false;
  } catch { return false; }
}
const firstThatWorks = async (calls: Call[]) => { for (const c of calls) if (await works(c)) return c; return undefined; };

const settlement = (engine: string) => {
  const m = marketId(engine);
  return {
    finish: call("finishPreparation", "open claims", "engine", (by) => contract("engine", by).finish_preparation(m, o)),
    payout: call("preparePayoutChunk", "prepare payouts", "engine", (by) => contract("engine", by).prepare_payout_chunk({ ...m, max_accounts: PAGE }, o)),
    snapshot: call("prepareSnapshotChunk", "prepare settlement snapshot", "engine", (by) => contract("engine", by).prepare_snapshot_chunk({ ...m, max_accounts: PAGE }, o)),
  };
};
export const settlementStep = (engine: string) => { const s = settlement(engine); return firstThatWorks([s.finish, s.payout, s.snapshot]); };
export const syncOutcome = (engine: string) => call("syncResolution", "copy the final outcome", "native", (by) => contract("native", by).sync_resolution(marketId(engine), o));

/** The upkeep this market needs now, most urgent first. */
export async function dueWork(engine: string, m: MarketSnapshot): Promise<Call[]> {
  const id = marketId(engine), s = m.settlement, live = m.active && !m.halted, now = m.risk.asOfTime, steps = settlement(engine);
  const roll = call("rollPages", "process the hourly update", "engine", async (by) => {
    const e = await readNow(contract("lens").market_state(id));
    return contract("engine", by).roll_pages({ ...id, expected_epoch: e.epoch, expected_work: e.work, expected_cursor: e.cursor, max_pages: 1 }, o);
  });
  const candidates = [
    { due: (live && now >= m.epoch.end) || m.risk.accountingState === 1, call: roll },
    { due: !m.halted && now >= m.listing.scheduledT, call: call("materializeScheduledHalt", "record the scheduled halt", "engine", (by) => contract("engine", by).materialize_scheduled_halt(id, o)) },
    { due: live && m.risk.pricingMode === 0, call: call("activatePricing", "open trading on the live index", "engine", (by) => contract("engine", by).activate_pricing(id, o)) },
    { due: live && m.risk.indexAvailable, call: call("samplePerp", "sample the book price", "account", (by) => contract("account", by).sample_perp(id, o)) },
    { due: !!(m.risk.pendingWork & 1), call: call("floorSweep", "process the backing floor", "engine", (by) => contract("engine", by).floor_sweep({ ...id, max_accounts: PAGE }, o)) },
    { due: s.oracleFinalityAccepted && s.finalOutcome === 3 && !s.invalidPriceReady, call: call("captureInvalidPrice", "capture the INVALID price", "engine", (by) => contract("engine", by).capture_invalid_price(id, o)) },
    { due: m.halted && !s.accountingComplete && !s.claimsEnabled, call: steps.snapshot },
    { due: s.oracleFinalityAccepted && !s.claimsEnabled && !s.recoveryRequired, call: steps.payout },
    { due: s.oracleFinalityAccepted && s.accountingComplete && !s.claimsEnabled && !s.recoveryRequired, call: steps.finish },
  ].filter((c) => c.due).map((c) => c.call);
  const ok = await Promise.all(candidates.map(works));
  return candidates.filter((_, i) => ok[i]);
}

/** What `withdraw_keeper` would move to this keeper's vault balance. Nothing earned makes the contract refuse. */
export const keeperEarnings = (engine: string, keeper: string) => readNow(contract("account").withdraw_keeper({ keeper, ...marketId(engine) }, o)).catch(() => 0n);

/** Accounts the contract would let a keeper reduce, among the first `scan` participants. */
export async function liquidatable(engine: string, participants: number, scan: number) {
  const ids = Array.from({ length: Math.min(participants, scan) }, (_, i) => i + 1), found: { trader: number; positionLots: bigint; mode: number }[] = [];
  for (let i = 0; i < ids.length; i += 8) {
    const rows = await Promise.all(ids.slice(i, i + 8).map((trader) => readNow(contract("lens").account_risk({ ...marketId(engine), trader }))));
    for (const r of rows) if (r.liquidation_mode !== 0) found.push({ trader: r.trader, positionLots: r.position_lots, mode: r.liquidation_mode });
  }
  return found;
}
export const liquidate = (engine: string, trader: number, lots: bigint, partner: number) => call("liquidate", `reduce account ${trader}`, "keeper", (by) =>
  contract("keeper", by).liquidate({ keeper: by.publicKey, ...marketId(engine), trader, max_lots: lots, max_examinations: 3, partner }, o));

export function reserveOptions(engine: string, owner: string | undefined, block: bigint) {
  return { queryKey: ["reserve", engine, owner] as const, refetchInterval: 4000, staleTime: 3500, queryFn: async () => {
    const lens = contract("lens"), who = owner ?? contracts.vault.address;
    const [{ ledger, value: r }, claimable] = await Promise.all([readAt(lens.reserve_position({ ...marketId(engine), owner: who }), block), owner ? readNow(lens.claimable({ ...marketId(engine), owner })) : 0n]);
    return { block: ledger, holders: BigInt(r.holders), total: r.total_shares,
      user: owner ? { shares: r.shares, noticed: r.noticed_shares, noticeAt: r.notice_at, prepared: r.prepared_atoms, redeem: r.redeemable_shares, claimable } : undefined };
  } };
}

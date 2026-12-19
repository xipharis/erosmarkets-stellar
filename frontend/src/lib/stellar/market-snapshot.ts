// One market, and optionally one account in it, as the screens expect them (`MarketSnapshot` and `TraderSnapshot` of
// `lib/reads.ts`). The lens contract returns everything in one simulated call, so it all belongs to one ledger.
import { deployment, marketByEngine } from "@/config/deployment";
import { closedLedger, contract, marketId, readAt, readNow, usdcAtoms } from "./contracts";
import { shape } from "./read-shape";

// The oracle gives every market it lists the same rule for a missing INVALID price (`eros-core` types.rs).
const INVALID_RULE = { captureGraceSecs: 3600n, fallbackListed: true, fallbackPriceWad: 5n * 10n ** 17n };
const lens = () => contract("lens");
type Screen = Awaited<ReturnType<typeof readScreen>>;
type Seat = Screen["trader"][number];
export const readScreen = (engine: string, viewer: string | undefined, minLedger?: bigint) => readNow(lens().screen({ ...marketId(engine), viewer: viewer ?? null }), minLedger);

/** `releasable` narrows its answer in bounded steps, because one transaction cannot search the whole range. */
export async function usableRelease(engine: string, trader: number, from = 0n, to = (1n << 63n) - 1n): Promise<bigint> {
  for (let min = from, max = to, i = 0; i < 64; i++) {
    if (min === max) return min;
    [min, max] = await readNow(lens().releasable({ ...marketId(engine), trader, min_atoms: min, max_atoms: max }));
  }
  throw new Error("The releasable amount did not settle.");
}

function marketOf(engine: string, s: Screen, touch: { bid_tick: number; ask_tick: number; bid_lots: bigint; ask_lots: bigint }) {
  const block = BigInt(s.ledger), t = s.terms, listed = marketByEngine(engine)!.stellar;
  return {
    block, blockHash: closedLedger(block, s.time).hash, timestamp: s.time, active: s.state.active, halted: t.halted,
    risk: shape(s.risk), settlement: shape(s.settlement),
    listing: { marketId: engine as `0x${string}`, scheduledT: s.state.scheduled_t, maxTraders: BigInt(t.max_traders), deploymentCapX: t.deployment_cap_x, template: t.template,
      minOrderLots: t.min_order_lots, maxOrderLots: t.max_order_lots, token: deployment.risk.collateralToken,
      listedAt: BigInt(listed.listedAt), invalidRule: { voidSecs: BigInt(listed.voidSecs), ...INVALID_RULE } },
    bestBid: touch.bid_tick, bestAsk: touch.ask_tick, touch: { bidSize: touch.bid_lots, askSize: touch.ask_lots },
    oiLots: t.oi_lots, participants: s.state.participant_count,
    epoch: { id: s.state.epoch, start: s.state.epoch_start, end: s.state.epoch_end, rate: t.epoch_rate, stopped: t.epoch_stopped },
    fundingEnabled: t.funding_enabled, profile: { profileHash: shape(s.risk.profile_hash), version: t.profile_version },
    leverageCaps: { long: t.long_cap_x, short: t.short_cap_x }, reserve: { lots: t.reserve_lots, cashQ: t.reserve_cash_q }, reserveCapBaseQ: t.reserve_cap_base_q,
    slacks: { s0: t.slack0_q, s1: t.slack1_q }, liqBudget: { cap: s.risk.liquidation_cap_lots, remaining: s.risk.liquidation_remaining_lots },
    maxFills: s.state.max_fills, work: s.state.work, marketOrderEpoch: s.state.market_order_epoch,
  };
}
export type MarketSnapshot = ReturnType<typeof marketOf>;

export const accountPreview = async (engine: string, t: Seat) =>
  ({ ...shape(t.preview), usableReleaseAtoms: await usableRelease(engine, t.id, t.release_min_atoms, t.release_max_atoms) });

const MAX_U256 = (1n << 256n) - 1n;
async function traderOf(engine: string, owner: string, s: Screen) {
  const seat = s.trader[0], { collateralVault: vault, collateralToken: token, collateralDecimals: decimals, collateralSymbol: symbol } = deployment.risk;
  const [wallet, preview] = await Promise.all([usdcAtoms(owner), seat && accountPreview(engine, seat)]);
  return { block: BigInt(s.ledger), assets: { vault, token, decimals, symbol }, traderId: seat?.id ?? 0, free: s.free_atoms, wallet,
    // A deposit carries its own authorization on Stellar, so there is no allowance to set first.
    allowance: MAX_U256,
    account: seat && preview ? { preview, riskView: shape(seat.risk), claimable: seat.claimable_atoms, claimed: seat.claimed, positionVersion: seat.position_version as bigint | undefined } : null };
}
export type TraderSnapshot = Awaited<ReturnType<typeof traderOf>>;

export async function readMarket(engine: string, minLedger?: bigint): Promise<MarketSnapshot> {
  const [s, touch] = await Promise.all([readScreen(engine, undefined, minLedger), readNow(lens().best_prices(marketId(engine)))]);
  return marketOf(engine, s, touch);
}
export async function readTrader(engine: string, owner: string, minLedger?: bigint): Promise<TraderSnapshot> {
  return traderOf(engine, owner, await readScreen(engine, owner, minLedger));
}
/** The market and the account from the same screen, so the two always describe the same ledger. */
export async function readTradingSnapshot(engine: string, owner: string, minLedger?: bigint) {
  const [s, touch] = await Promise.all([readScreen(engine, owner, minLedger), readNow(lens().best_prices(marketId(engine)))]);
  const market = marketOf(engine, s, touch);
  try { return { market, trader: await traderOf(engine, owner, s), accountError: false }; }
  catch { return { market, trader: undefined, accountError: true }; }
}

/** Size resting at each price on both sides, best first. */
export async function readLevels(engine: string, depth: number) {
  const side = (bids: boolean) => readAt(lens().book_side({ ...marketId(engine), bids, depth }));
  const [bids, asks] = await Promise.all([side(true), side(false)]);
  return { block: bids.ledger < asks.ledger ? bids.ledger : asks.ledger, bids: bids.value.levels, asks: asks.value.levels };
}

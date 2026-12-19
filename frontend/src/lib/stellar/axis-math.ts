// Between the screens' whole ticks and lots and what AXIS stores. 1 tick = 0.001 USDC, 1 lot = 0.001 of a token.
import { axisBook, type AxisOrder } from "@eros/stellar-clients/axis-book";
import type { L2, L2Level } from "../spot-math";

const WAD_PER_TICK = 10n ** 15n, UNITS_PER_LOT = 1000n;
export type AxisRow = AxisOrder & { amount: bigint; expires: number };

export const bidTick = (wad: bigint) => Number(wad / WAD_PER_TICK);
export const askTick = (wad: bigint) => Number((wad + WAD_PER_TICK - 1n) / WAD_PER_TICK);

/** Price levels, best first. Another maker's in-between price is shown at the nearest worse tick, never a better one. */
export function axisLevels(orders: readonly AxisOrder[], outcome: string, collateral: string, scale: bigint, block: bigint): L2 {
  const book = axisBook(orders, outcome, collateral, scale);
  const levels = (rows: typeof book.bids, tickOf: (wad: bigint) => number) => {
    const out: { tick: number; units: bigint }[] = [];
    for (const { priceWad, units } of rows) {
      const tick = tickOf(priceWad), last = out.at(-1);
      if (tick < 1 || tick > 999) continue;
      if (last?.tick === tick) last.units += units; else out.push({ tick, units });
    }
    return out.map((l): L2Level => ({ tick: l.tick, lots: l.units / UNITS_PER_LOT })).filter((l) => l.lots > 0n);
  };
  return { block, bids: levels(book.bids, bidTick), asks: levels(book.asks, askTick) };
}

/** One wallet order as the screens show it: size is what is still open, not only what its wallet can back right now. */
export function axisOrderView(o: AxisRow, outcome: string, collateral: string, scale: bigint) {
  const isBuy = o.selling === collateral, book = axisBook([{ ...o, backed: o.amount }], outcome, collateral, scale);
  const l = (isBuy ? book.bids : book.asks)[0];
  return { id: o.id, isBuy, tick: isBuy ? bidTick(l.priceWad) : askTick(l.priceWad), lots: l.units / UNITS_PER_LOT };
}

/** A recorded AXIS fill: the taker sold `sold` units of `selling` for `bought` units of the other token. */
export function axisFill(selling: string, sold: bigint, bought: bigint, collateral: string, scale: bigint) {
  const takerBuy = selling === collateral, cost = takerBuy ? sold : bought, units = takerBuy ? bought : sold;
  if (units <= 0n) return undefined;
  const tick = Number((cost * 1000n + (units * scale) / 2n) / (units * scale));
  return { tick, lots: units / UNITS_PER_LOT, takerBuy };
}

/** How much of a token earlier orders still need. The API lists an order some seconds after it is placed; the allowance on
 * chain already covers it, so the larger one counts. Holdings cap the allowance, or cancelled orders would keep adding to it. */
export const reservedSpend = (listed: bigint, chain: { allowance: bigint; balance: bigint }) => {
  const covered = chain.allowance < chain.balance ? chain.allowance : chain.balance;
  return listed > covered ? listed : covered;
};

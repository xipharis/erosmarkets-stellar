/** `full`: the whole position (Close position), whose remaining collateral is returned to the wallet. */
export type CloseIntent = { nonce: number; side: "buy" | "sell"; size: string; price: string; full: boolean };
export function expiryBlock(input: string, current: bigint) {
  if (!input.trim()) return 0;
  if (!/^\d+$/.test(input)) throw new Error("Expiry must be a ledger number");
  const block = BigInt(input);
  if (block <= current || block > 0xffffffffn) throw new Error("Expiry must be a future ledger below 4,294,967,296");
  return Number(block);
}
/** Worst price a market order or close may reach beyond the touch: 20 ticks (0.020). */
export const MARKET_SLIPPAGE_TICKS = 20;
/** Quotes can move while a first trade's three transactions confirm, about five seconds each. */
export const MOVE_ALLOWANCE_TICKS = 5;
type DepthLevel = { tick: number; bidLots: bigint; askLots: bigint };

/**
 * Limit tick for an order priced like a market order: the level at which the book depth (`levels`) covers
 * the whole size, never more than `maxSlip` ticks beyond the touch. Without depth it uses the touch; 0 when
 * the opposite side of the book is empty.
 */
export function marketTick(lots: bigint, isBuy: boolean, bid: number, ask: number, levels: DepthLevel[] = [], maxSlip = MARKET_SLIPPAGE_TICKS) {
  const touch = isBuy ? ask : bid;
  if (!touch || !levels.length) return touch;
  const bound = isBuy ? Math.min(999, touch + maxSlip) : Math.max(1, touch - maxSlip);
  const side = levels.filter((l) => isBuy ? l.tick >= touch && l.tick <= bound && l.askLots > 0n : l.tick <= touch && l.tick >= bound && l.bidLots > 0n)
    .sort((a, b) => isBuy ? a.tick - b.tick : b.tick - a.tick);
  let filled = 0n;
  for (const l of side) { filled += isBuy ? l.askLots : l.bidLots; if (filled >= lots) return l.tick; }
  return bound;
}

/** The limit a market order is sent with: `marketTick` plus the movement allowance, inside the same bound. Fills still happen
 * at the best prices on the book; the limit is only the worst one accepted. */
export function marketLimit(lots: bigint, isBuy: boolean, bid: number, ask: number, levels: DepthLevel[] = []) {
  const tick = marketTick(lots, isBuy, bid, ask, levels);
  if (!tick) return 0;
  return isBuy ? Math.min(999, ask + MARKET_SLIPPAGE_TICKS, tick + MOVE_ALLOWANCE_TICKS) : Math.max(1, bid - MARKET_SLIPPAGE_TICKS, tick - MOVE_ALLOWANCE_TICKS);
}

/** Reduce-only close priced like a market order (see `marketLimit`). */
export function closeIntent(lots: bigint, bid: number, ask: number, bps = 10000, levels: DepthLevel[] = []): CloseIntent {
  if (!lots || !Number.isInteger(bps) || bps < 1 || bps > 10000) throw new Error("No position to reduce");
  const size = (lots < 0n ? -lots : lots) * BigInt(bps) / 10000n;
  if (!size) throw new Error("Reduction is below one lot");
  const selling = lots > 0n;
  const tick = marketLimit(size, !selling, bid, ask, levels);
  return { nonce: Date.now(), side: selling ? "sell" : "buy", size: `${size / 1000n}.${String(size % 1000n).padStart(3, "0")}`,
    price: tick ? `0.${String(tick).padStart(3, "0")}` : "", full: bps === 10000 };
}

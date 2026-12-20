import type { Leverage } from "./depth-model";

export type Side = "long" | "short";
export const TRADE_QUESTION = "Will rates be cut?";
export const MARGIN = 100;
export const ENTRY = 500;
export const LOW = 450;
export const HIGH = 550;

// A repeating demo in the market's 0.001 ticks. No live quotes or wallet reads.
// Keep the whole move small enough to show both sides of the trade at 5×.
const MOVES = [
  30, 32, 29, 36, 31, 27, 29, 19, 22, 15, 18, 6, 2, 5, -3, 0,
  -9, -15, -11, -18, -23, -19, -27, -30, -26, -32, -29, -24, -25, -15, -17, -12,
  -8, -16, -9, -3, 2, -2, 0, -5, -1, -7, 2, -1, 6, 4, 13, 9,
  16, 12, 15, 8, 10, 5, -2, 4, 2, 11, 10, 19, 15, 25, 20, 22,
];

function sample(index: number) {
  return ENTRY + MOVES[(index % MOVES.length + MOVES.length) % MOVES.length];
}

export function quoteAt(time: number) {
  const index = Math.floor(time);
  return Math.round(sample(index) + (sample(index + 1) - sample(index)) * (time - index));
}

// The dashed line is entry. The last point follows the selected price even
// when the user pauses the tape and moves the odds themselves.
export function priceTrace(time: number, tick: number) {
  const y = (value: number) => 145 - (value - ENTRY) * .68;
  const first = Math.floor(time) - 31;
  let path = "";
  for (let i = first; i < first + 31; i++) {
    const x = 393 - (time - i) * 5;
    path += `${i === first ? "M" : "L"}${x.toFixed(2)} ${y(sample(i)).toFixed(2)}`;
  }
  return { path: path + `L393 ${y(tick)}`, end: y(tick) };
}

// The same price-only example as How it works, with fixed margin instead
// of fixed claims. At 50¢ entry both sides back 200 claims per $100.
export function tradeAt(tick: number, leverage: Leverage, side: Side) {
  const position = MARGIN * leverage;
  const backing = side === "long" ? ENTRY : 1000 - ENTRY;
  const cents = Math.round((tick - ENTRY) * position * 100 / backing) * (side === "long" ? 1 : -1);
  const sign = cents < 0 ? "−" : cents > 0 ? "+" : "";
  const [whole, fraction] = (Math.abs(cents) / 100).toFixed(2).split(".");
  return { position, whole: `${sign}$${whole}`, fraction: "." + fraction };
}

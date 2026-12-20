// A synthetic book for the landing page. No wallet, quotes or network reads.
// Prices are expressed in the market's 0.001 ticks. Each cross-section is a
// snapshot of resting size by price, with older snapshots further back.
export const LEVELS = 64;
export const ROWS = 60;
export const INTERVAL = 0.18;
export const HALF_SPREAD = 5;
export const MIN_TICK = 50;
export const MAX_TICK = 950;
export const LEVERAGE_STEPS = [1, 2, 3, 4, 5] as const;
export type Leverage = typeof LEVERAGE_STEPS[number];
export const DEFAULT_LEVERAGE: Leverage = 3;
export const clampTick = (tick: number) => Math.min(MAX_TICK, Math.max(MIN_TICK, Math.round(tick)));

export function midTick(t: number) {
  return 530 + 85 * Math.cos(t * .4) + 34 * Math.sin(t * .83) +
    12 * Math.sin(t * 1.85) + 5 * Math.sin(t * 3.4);
}

export function quotes(tick: number) {
  const mid = clampTick(tick);
  return { bid: mid - HALF_SPREAD, ask: mid + HALF_SPREAD, mid };
}

// Several moving clusters of limit orders on each side of the spread.
// Sampling the same time again always produces the same snapshot.
function cluster(distance: number, width: number) {
  return Math.exp(-distance * distance / (width * width));
}

function sizes(t: number, side: number) {
  const levels = new Float32Array(LEVELS + 1);
  const a = .28 + .065 * Math.sin(.6 * t + side);
  const b = .55 + .07 * Math.cos(.68 * t);
  const c = .77 + .055 * Math.sin(.46 * t);
  const near = 75 + 50 * Math.sin(.86 * t);
  const middle = 151 + 74 * Math.cos(.57 * t + side);
  const far = 57 + 36 * Math.sin(.64 * t + side * 2);
  for (let i = 0; i <= LEVELS; i++) {
    const u = i / LEVELS;
    const activity = 12 + 10 * Math.sin(u * 9 - t * .7) +
      near * cluster(u - a, .145) + middle * cluster(u - b, .145) + far * cluster(u - c, .12);
    const ripple = 1 + .095 * Math.cos(u * 41 + t) + .023 * Math.sin(i * 1.4 - t * 1.8) +
      .09 * Math.sin(u * 22 - t * 1.3) + .013 * Math.cos(i * 3 + t * 2.3);
    levels[i] = activity * ripple * Math.min(1, (1 - u) * 8, .13 + u * 5);
  }
  return levels;
}

function snapshot(step: number) {
  const t = step * INTERVAL;
  return { mid: midTick(t), bids: sizes(t, 1), asks: sizes(t + 3.5, -1) };
}

// Only one new pair of profiles needs to be generated per interval.
export function depthHistory() {
  let step = 0;
  const frames = Array.from({ length: ROWS + 2 }, (_, i) => snapshot(1 - i));
  return (time: number) => {
    const next = Math.floor(time / INTERVAL);
    if (next < step || next - step > ROWS) {
      step = next;
      for (let i = 0; i < frames.length; i++) frames[i] = snapshot(step + 1 - i);
    }
    while (step < next) {
      frames.pop();
      frames.unshift(snapshot(++step + 1));
    }
    return { frames, blend: time / INTERVAL - next };
  };
}

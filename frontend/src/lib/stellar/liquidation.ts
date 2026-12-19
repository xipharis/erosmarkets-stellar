// The prices at which a position would fall below maintenance or initial margin, found with the engine's own margin
// rules: the lens answers "how healthy is this account if the mark were here?" for up to 40 prices per call.
import { contract, marketId, readNow } from "./contracts";

export type HealthPoint = { tick: number; status: number };
export const BELOW_IM = 2, BELOW_MM = 3;
const FIRST = 1, LAST = 999, PER_CALL = 40;

/** The price nearest to `mark` whose status is at least `limit`; undefined when no price reaches it. Two steps: a coarse
 * pass over every price, then each single price between the last safe point and the first unsafe one. */
export async function nearestTick(mark: number, limit: number, coarse: HealthPoint[], evaluate: (ticks: number[]) => Promise<HealthPoint[]>): Promise<number | undefined> {
  const unsafe = coarse.filter((p) => p.status >= limit).sort((a, b) => Math.abs(a.tick - mark) - Math.abs(b.tick - mark))[0];
  if (!unsafe) return undefined;
  const between = coarse.filter((p) => p.status < limit && (unsafe.tick <= mark ? p.tick > unsafe.tick : p.tick < unsafe.tick))
    .sort((a, b) => Math.abs(a.tick - unsafe.tick) - Math.abs(b.tick - unsafe.tick))[0];
  if (!between) return unsafe.tick;
  const [lo, hi] = [Math.min(unsafe.tick, between.tick), Math.max(unsafe.tick, between.tick)];
  const fine = await evaluate(Array.from({ length: hi - lo + 1 }, (_, i) => lo + i));
  return fine.filter((p) => p.status >= limit).sort((a, b) => Math.abs(a.tick - mark) - Math.abs(b.tick - mark))[0]?.tick ?? unsafe.tick;
}

export const coarseTicks = (): number[] => Array.from({ length: PER_CALL }, (_, i) => FIRST + Math.round(i * (LAST - FIRST) / (PER_CALL - 1)));

export async function marginPrices(engine: string, trader: number, mark: number): Promise<{ liquidation?: number; initial?: number }> {
  const evaluate = (ticks: number[]) => readNow(contract("lens").health_at({ ...marketId(engine), trader, ticks }));
  const coarse = await evaluate(coarseTicks());
  const [liquidation, initial] = await Promise.all([nearestTick(mark, BELOW_MM, coarse, evaluate), nearestTick(mark, BELOW_IM, coarse, evaluate)]);
  return { liquidation, initial };
}

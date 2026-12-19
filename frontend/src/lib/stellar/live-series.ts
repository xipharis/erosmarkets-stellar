import type { LiveSeries } from "../live-series";
import { engineEvents } from "./chain-events";

const LOOKBACK = 60; // about five minutes; older points come from /api/price-history
const price = (wad: bigint) => Number(wad / 10n ** 12n) / 1e6;
export type StellarSeries = LiveSeries & { next?: string };

/** Add what happened since the last read. The RPC cursor makes this exact: nothing is read twice or skipped. */
export async function readLiveSeries(engine: string, head: bigint, previous: StellarSeries): Promise<StellarSeries> {
  const from = previous.next ? { cursor: previous.next } : { ledger: Math.max(1, Number(head) - LOOKBACK) };
  const page = await engineEvents(engine, from), block = (n: number) => BigInt(n);
  const index = [...previous.index], perp = [...previous.perp], trades = [...previous.trades];
  for (const { name, args: a, ledger, time, tx } of page.events) {
    if (name === "ObservationAccepted") index.push({ valid: a.depth_valid === true, t: Number(a.observed_at), v: price(a.price_wad as bigint), block: block(ledger) });
    if (name === "PerpObservationRecorded") perp.push({ valid: a.valid === true, t: Number(a.t), v: price(a.mid_wad as bigint), block: block(ledger) });
    if (name === "Fill") trades.push({ t: time, tick: Number(a.tick), size: a.size as bigint, block: block(ledger), tx: tx as `0x${string}` });
  }
  return { index: index.slice(-2000), perp: perp.slice(-2000), trades: trades.slice(-500), since: previous.since ?? head - BigInt(LOOKBACK), cursor: block(page.through), next: page.cursor };
}

// The Stellar build's `@/server/price-history`: the last day of INDEX, perp and trade events, read from the network's RPC
// and kept in memory so a chart opens populated. This is a cache of chain data, not the indexer.
import { engineEvents, type ChainEvent } from "@/lib/stellar/chain-events";
import { latestLedger } from "@/lib/stellar/contracts";
import type { HistoryEvent } from "@/lib/history";

export type StoredPrices = { engine: string; from: number; through: number; spanSeconds: number; prices: HistoryEvent[] };
const SPAN_SECONDS = Math.max(3600, Math.min(6 * 86400, Math.round(Number(process.env.PRICE_HISTORY_HOURS || 24) * 3600)));
const FRESH_MS = 10_000, MAX_PAGES = 60, LEDGER_SECONDS = 5;
const KINDS = new Set(["ObservationAccepted", "PerpObservationRecorded", "Fill"]);
type Stored = { cursor?: string; through: number; prices: HistoryEvent[]; at: number };
const stored = new Map<string, Stored>(), running = new Map<string, Promise<Stored>>();

const camel = (s: string) => s.replace(/_(.)/g, (_, c: string) => c.toUpperCase());
const row = (engine: string, e: ChainEvent): HistoryEvent => ({ id: e.id, engine, kind: e.name, block: e.ledger, logIndex: e.index, timestamp: String(e.time), txHash: e.tx as `0x${string}`,
  payload: JSON.stringify(Object.fromEntries(Object.entries(e.args).map(([k, v]) => [camel(k), typeof v === "bigint" ? v.toString() : v]))) });

async function refresh(engine: string): Promise<Stored> {
  const old = stored.get(engine), since = Math.floor(Date.now() / 1000) - SPAN_SECONDS;
  const from = old?.cursor ? { cursor: old.cursor } : { ledger: Math.max(1, Number((await latestLedger()).number) - Math.ceil(SPAN_SECONDS / LEDGER_SECONDS)) };
  const page = await engineEvents(engine, from, { maxPages: MAX_PAGES });
  const prices = [...(old?.prices ?? []), ...page.events.filter((e) => KINDS.has(e.name)).map((e) => row(engine, e))];
  const value = { cursor: page.cursor, through: page.through, at: Date.now(), prices: prices.filter((e) => Number(e.timestamp) >= since) };
  stored.set(engine, value);
  return value;
}

export async function storedPrices(engine: string): Promise<StoredPrices> {
  const known = stored.get(engine);
  let value = known;
  if (!known || Date.now() - known.at >= FRESH_MS) {
    let job = running.get(engine);
    if (!job) { job = refresh(engine).finally(() => running.delete(engine)); running.set(engine, job); }
    // If the RPC is briefly unavailable, yesterday's points are still true.
    value = await job.catch((e) => { if (known) return known; throw e; });
  }
  return { engine, from: value!.prices[0]?.block ?? value!.through, through: value!.through, spanSeconds: SPAN_SECONDS, prices: value!.prices };
}

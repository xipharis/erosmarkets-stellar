"use client";
// The Stellar build's `@/lib/reads`: the same hooks and shapes as `lib/reads.ts`. A market and an account come from one
// contract view at one ledger. "Block" means ledger, and a ledger is final as soon as it closes.
import { useEffect, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { bookTicks } from "../book-depth";
import type { OracleRecord } from "../market-place";
import { latestLedger } from "./contracts";
import { ensureDeployment } from "./deployment-check";
import { readLiveSeries, type StellarSeries } from "./live-series";
import { readLevels, readMarket, readTrader, readTradingSnapshot, type MarketSnapshot } from "./market-snapshot";
import { readOracle } from "./oracle-reads";

export { client } from "./public-client";
export type { MarketSnapshot, TraderSnapshot } from "./market-snapshot";
export type { Point, Trade } from "../live-series";
const every = { refetchInterval: 4000, staleTime: 3500 } as const;

function useSticky<T extends { data: unknown }>(q: T, scope = "public"): T {
  const last = useRef<{ scope: string; data: T["data"] }>({ scope, data: undefined });
  if (last.current.scope !== scope) last.current = { scope, data: undefined };
  if (q.data !== undefined) last.current.data = q.data;
  return { ...q, data: q.data ?? last.current.data };
}

export function useHead() {
  return useSticky(useQuery({ queryKey: ["head"], ...every, queryFn: async () => {
    const l = await latestLedger(), age = Date.now() - Number(l.timestamp) * 1000;
    if (age < -5000 || age > 30000) throw new Error("The RPC's latest ledger is stale or has an invalid time.");
    return { number: l.number, timestamp: l.timestamp, at: Date.now() };
  } }));
}

export function marketOptions(engine: string, block: bigint | undefined) {
  return { queryKey: ["market", engine], enabled: block !== undefined, ...every, queryFn: async () => { await ensureDeployment(); return readMarket(engine); } };
}
export function useMarket(engine: string, block: bigint | undefined) {
  return useSticky(useQuery(marketOptions(engine, block)), engine);
}
export function useTrader(engine: string, owner: string | undefined, block: bigint | undefined) {
  return useSticky(useQuery({ queryKey: ["trader", engine, owner], enabled: !!owner && block !== undefined, ...every, queryFn: () => readTrader(engine, owner!) }), `${engine}:${owner ?? "disconnected"}`);
}
export function tradingSnapshotOptions(engine: string, owner: string | undefined, block: bigint | undefined, readPublicMarket: () => Promise<MarketSnapshot> = marketOptions(engine, block).queryFn) {
  return { queryKey: ["trading-snapshot", engine, owner], enabled: block !== undefined, ...every, queryFn: async () => {
    if (!owner) return { market: await readPublicMarket(), trader: undefined, accountError: false };
    await ensureDeployment();
    return readTradingSnapshot(engine, owner);
  } };
}
export function useTradingSnapshot(engine: string, owner: string | undefined, block: bigint | undefined) {
  const qc = useQueryClient();
  return useSticky(useQuery(tradingSnapshotOptions(engine, owner, block, () => qc.fetchQuery(marketOptions(engine, block)))), `${engine}:${owner ?? "disconnected"}`);
}

export type Level = { tick: number; bidLots: bigint; askLots: bigint };
export function ladderOptions(engine: string, block: bigint | undefined, bestBid: number, bestAsk: number, span = 30) {
  return { queryKey: ["ladder", engine, bestBid, bestAsk, span], enabled: block !== undefined, ...every, queryFn: async (): Promise<Level[]> => {
    if (bestBid === 0 && bestAsk === 0) return [];
    const { bids, asks } = await readLevels(engine, span), at = (side: typeof bids) => new Map(side.map((l) => [l.tick, l.lots])), bid = at(bids), ask = at(asks);
    return bookTicks(bestBid, bestAsk, span).map((tick) => ({ tick, bidLots: bid.get(tick) ?? 0n, askLots: ask.get(tick) ?? 0n }));
  } };
}
export function useLadder(engine: string, block: bigint | undefined, bestBid: number, bestAsk: number, span = 30) {
  return useQuery(ladderOptions(engine, block, bestBid, bestAsk, span));
}

const empty = (): StellarSeries => ({ index: [], perp: [], trades: [] });
export function useLiveSeries(engine: string, head: bigint | undefined): StellarSeries {
  const context = useRef({ engine, busy: false, series: empty() });
  if (context.current.engine !== engine) context.current = { engine, busy: false, series: empty() };
  const [result, setResult] = useState({ engine, series: empty() });
  useEffect(() => {
    const current = context.current;
    if (head === undefined || current.busy) return;
    current.busy = true;
    void readLiveSeries(engine, head, current.series).catch((e: unknown): StellarSeries => ({ ...current.series, error: e instanceof Error ? e.message : String(e) })).then((series) => {
      if (context.current !== current) return;
      current.series = series;
      setResult({ engine, series });
    }).finally(() => { current.busy = false; });
  }, [engine, head]);
  return result.engine === engine ? result.series : empty();
}

const oracleOptions = (id: string, engine?: string) => ({ queryKey: ["oracle-market", id, engine], queryFn: async () => { await ensureDeployment(); return readOracle(engine ?? id); } });

export function useOracleMarket(id: `0x${string}`, engine?: string) {
  return useQuery({ ...oracleOptions(id, engine), refetchInterval: 15000 });
}

/** The oracle's state and outcome for several markets, in the order given. A final result is not read again. */
export function useOracleRecords(items: { id: string; engine?: string }[]) {
  const reads = useQueries({ queries: items.map((m) => ({ ...oracleOptions(m.id, m.engine),
    refetchInterval: (q: { state: { data?: Awaited<ReturnType<typeof readOracle>> } }) => Number(q.state.data?.resolution.state) === 10 ? false as const : 30_000 })) });
  return { loading: reads.some((q) => q.isLoading), records: reads.map((q): OracleRecord => q.data && { state: Number(q.data.resolution.state), outcome: Number(q.data.resolution.outcome) }) };
}

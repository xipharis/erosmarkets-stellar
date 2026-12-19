"use client";
import { useQuery } from "@tanstack/react-query";
import { marginPrices } from "./stellar/liquidation";
import type { MarketSnapshot, TraderSnapshot } from "./stellar/reads";

/** Liquidation and initial-margin prices of an open, leveraged position. They drift with time, so they are re-read. */
export function useMarginPrices(m?: MarketSnapshot, t?: TraderSnapshot) {
  const p = t?.account?.preview, backed = !!p && p.e0Q >= 0n && p.e1Q >= 0n;
  const enabled = !!m && !!t?.traderId && !!p && p.positionLots !== 0n && !backed && p.id.markAvailable;
  const mark = enabled ? Number(p.id.markWad / 10n ** 15n) : 0;
  const q = useQuery({ queryKey: ["margin-prices", m?.listing.marketId, t?.traderId, p?.positionLots.toString()], enabled, refetchInterval: 15_000, staleTime: 10_000,
    queryFn: () => marginPrices(m!.listing.marketId, t!.traderId, mark) });
  return { backed, enabled, data: enabled ? q.data : undefined, isError: q.isError };
}

"use client";
// The Stellar build's `@/lib/order-reads`: the lens lists an account's resting orders from the book itself, so the list is
// complete and never depends on what this browser remembers.
import { useQuery } from "@tanstack/react-query";
import { contract, marketId, readAt } from "./contracts";

export function useOrders(engine: string, _owner: string | undefined, traderId: number | undefined, block: bigint | undefined) {
  return useQuery({
    queryKey: ["orders", engine, traderId],
    enabled: traderId !== undefined && block !== undefined,
    refetchInterval: 4000, staleTime: 3500,
    queryFn: async () => {
      if (!traderId) return { block: block!, complete: true, orders: [] };
      const { ledger, value } = await readAt(contract("lens").open_orders({ ...marketId(engine), trader: traderId }), block!);
      return { block: ledger, complete: true, orders: value.map((o) => ({ id: o.id, size: o.lots, tick: o.tick, flags: (o.is_buy ? 1 : 0) | (o.reduce_only ? 2 : 0), expiryBlock: Number(o.expiry_ledger) })) };
    },
  });
}

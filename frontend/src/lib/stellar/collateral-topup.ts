// The Stellar build's `@/lib/collateral-topup`: how much collateral an order needs, answered by the engine. The lens tries
// "add this much, then place the order" without changing anything, and `planTopUp` picks the amount from the answers.
import { useQuery } from "@tanstack/react-query";
import { contract, marketId, readNow } from "./contracts";
import { planTopUp, type TopUpRequest, type TopUpState } from "../topup-plan";

export function useCollateralTopUp(r: TopUpRequest): TopUpState {
  const q = useQuery({
    queryKey: ["collateral-topup", r.engine, r.owner, r.traderId, r.order?.isBuy, r.order?.tick, r.order?.lots.toString(), r.fresh, r.leverage,
      r.marketCashAtoms.toString(), r.free?.toString(), r.wallet?.toString()],
    enabled: r.enabled && !!r.owner && !!r.order && r.block !== undefined && r.free !== undefined && r.wallet !== undefined,
    // Refreshed on a timer, not per ledger, so the last answer stays on screen while the next one loads.
    staleTime: 3500, refetchInterval: 5000, retry: 1,
    queryFn: () => {
      const order = r.order!, base = { ...marketId(r.engine), owner: r.owner!, is_buy: order.isBuy, limit_tick: order.tick, lots: order.lots };
      return planTopUp({ ...order, fresh: r.fresh, steady: true, leverage: r.leverage, markWad: r.markWad, marketCashAtoms: r.marketCashAtoms, budgetAtoms: r.free! + r.wallet! }, async (atoms) => {
        const p = await readNow(contract("lens").preview_funded_order({ ...base, atoms }), r.block);
        return { rejection: p.rejection, acceptedCapLots: p.accepted_cap_lots, eMinQ: p.e_min_q, requiredImQ: p.required_im_q };
      });
    },
  });
  return { data: q.data, isError: q.isError };
}

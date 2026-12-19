"use client";
// The Stellar build's `@/lib/native`: the fully backed YES/NO pairs of a market and what an account holds of them.
import { useQuery } from "@tanstack/react-query";
import { nativeBinding } from "@/config/native";
import { deployment } from "@/config/deployment";
import type { ResolutionEvent } from "@/server/resolution-events";
import { PublicError } from "../public-error";
import { contract, marketId, readAt, readNow } from "./contracts";
import { tokenAtoms } from "./tokens";

const WAD = 10n ** 18n;
export type NativeSnapshot = NonNullable<Awaited<ReturnType<typeof readNative>>>;

export async function readNative(engine: string, owner: string | undefined, minLedger?: bigint) {
  const binding = nativeBinding(engine);
  if (!binding) return undefined;
  const native = contract("native"), id = marketId(engine);
  const [{ ledger: block, value: v }, issuanceOpen, config, held] = await Promise.all([readAt(native.vault(id), minLedger), readNow(native.view_issuance_open(id)), readNow(native.config()),
    owner ? Promise.all([tokenAtoms(binding.yesToken, owner), tokenAtoms(binding.noToken, owner)]) : undefined]);
  if (v.yes !== binding.yesToken || v.no !== binding.noToken || config.token !== deployment.risk.collateralToken) throw new PublicError("The YES and NO tokens do not match the reviewed deployment.");
  // The same single floor as the contract's redeem.
  const wallet = held && { yes: held[0], no: held[1], redeemable: v.resolved ? (held[0] * v.payout_yes_wad + held[1] * (WAD - v.payout_yes_wad)) / WAD : 0n };
  return { binding, block, resolved: v.resolved, payoutYesWad: v.payout_yes_wad, outstandingSets: v.outstanding_sets, totalRedeemed: v.total_redeemed_atoms, issuanceOpen, wallet };
}

export function useNative(engine: string, owner: string | undefined, block: bigint | undefined) {
  return useQuery({ queryKey: ["native", engine, owner], enabled: !!nativeBinding(engine) && block !== undefined, queryFn: () => readNative(engine, owner), refetchInterval: 8000 });
}

export function useResolutionEvents(engine: string) {
  return useQuery({ queryKey: ["resolution-events", engine], refetchInterval: 15000, retry: 2,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/resolution-events/${engine}`, { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Resolution history unavailable.");
      return (await response.json()) as { through: number; events: ResolutionEvent[] };
    } });
}

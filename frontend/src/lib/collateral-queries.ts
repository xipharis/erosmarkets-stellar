import type { Address } from "@/lib/hex";
import { client } from "@/lib/stellar/public-client";
import { readPinned } from "./pinned-read";

/** A new head updates the next poll without abandoning an in-flight owner read. */
export function releasePreviewOptions(engine: Address, owner: Address | undefined, traderId: number, amount: bigint, block: bigint) {
  return {
    queryKey: ["release-preview", engine.toLowerCase(), owner?.toLowerCase(), traderId, amount.toString()] as const,
    refetchInterval: 4000,
    staleTime: 3500,
    queryFn: () => readPinned(block, () => client.readContract({ address: engine, functionName: "previewRelease", args: [traderId, amount], blockNumber: block })),
  };
}

export function reserveOptions(engine: Address, owner: Address | undefined, block: bigint) {
  return {
    queryKey: ["reserve", engine.toLowerCase(), owner?.toLowerCase()] as const,
    refetchInterval: 4000,
    staleTime: 3500,
    queryFn: () => readPinned(block, async () => {
      const address = await client.readContract({ address: engine, functionName: "reserveVault", blockNumber: block });
      const [holders, total] = await client.readMany({ blockNumber: block, allowFailure: false, contracts: [{ address, functionName: "holderCount" }, { address, functionName: "totalShares" }] });
      if (!owner) return { address, holders, total, user: undefined };
      const claimable = await client.readContract({ address: engine, functionName: "claimableAtoms", args: [owner], blockNumber: block });
      const [shares, noticed, noticeAt, prepared, redeem] = await client.readMany({ blockNumber: block, allowFailure: false, contracts: (["shares", "noticedShares", "noticeAt", "preparedAtoms", "maxRedeem"] as const).map((functionName) => ({ address, functionName, args: [owner] })) });
      return { address, holders, total, user: { shares, noticed, noticeAt, prepared, redeem, claimable } };
    }),
  };
}

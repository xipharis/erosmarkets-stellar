"use client";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "@/lib/hex";
import { deployment } from "@/config/deployment";
import { usdcAtoms } from "@/lib/stellar/contracts";
import { getTestUsdc } from "@/lib/stellar/faucet";
import { useTx } from "@/lib/stellar/tx";
import { atomsToUsdc } from "@/lib/units";
import { useOwner } from "@/components/wallet";
import { TxFeedback } from "./tx-feedback";
import { Button } from "./ui";
import { chainCopy } from "@/config/chain";

const AMOUNTS = [1_000, 5_000] as const;
const symbol = deployment.risk.collateralSymbol;

/** Swaps free test XLM for Circle's test USDC on the network's own exchange. */
export function TestUsdcFaucet({ address, xlmAtoms, close, reopen }: { address: Address; xlmAtoms?: bigint; close: () => void; reopen: () => void }) {
  const owner = useOwner(), tx = useTx();
  const balance = useQuery({ queryKey: ["test-usdc-balance", address],
    queryFn: () => usdcAtoms(address), refetchInterval: 15000 });
  const busy = tx.state.status === "pending" || tx.state.status === "sent";
  const blocker = owner.address?.toLowerCase() !== address.toLowerCase() ? "Connect this wallet to receive test tokens."
    : xlmAtoms === 0n ? `Get ${chainCopy.testXlm} first: it pays for the USDC.` : undefined;
  async function buy(whole: number) {
    // The wallet's confirmation prompt cannot appear above an open modal dialog.
    close();
    try { await tx.run(address, getTestUsdc(address, whole)); }
    finally { void balance.refetch(); reopen(); }
  }
  return <div className="mt-4 border-t border-line pt-4" aria-label={`${symbol} faucet`}>
    <div className="flex items-center justify-between gap-3">
      <span className="label text-fg-2">{symbol} faucet</span>
      <span className="tnum text-xs">Wallet: {balance.data !== undefined ? `${atomsToUsdc(balance.data)} ${symbol}` : balance.isPending ? "Reading…" : "unavailable"}</span>
    </div>
    <p className="mt-2 text-xs text-fg-3">Test dollars with no monetary value, bought with free test XLM on the Stellar test exchange.</p>
    <div className="mt-3 grid grid-cols-2 gap-2">
      {AMOUNTS.map((whole) => <Button key={whole} disabled={busy || !!blocker} onClick={() => buy(whole)}>Get {whole.toLocaleString()} {symbol}</Button>)}
    </div>
    {blocker && <p className="mt-2 text-xs text-fg-3">{blocker}</p>}
    <div className="mt-2"><TxFeedback state={tx.state} /></div>
  </div>;
}

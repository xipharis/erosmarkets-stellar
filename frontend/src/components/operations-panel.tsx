"use client";
// The Stellar build's market upkeep panel. One transaction can call one contract function, so each button is one bounded step.
import { useQuery } from "@tanstack/react-query";
import type { Address } from "@/lib/hex";
import { useOwner } from "@/components/wallet";
import type { MarketSnapshot } from "@/lib/stellar/reads";
import { useTx } from "@/lib/stellar/tx";
import { dueWork, keeperEarnings, liquidatable, liquidate } from "@/lib/stellar/upkeep";
import { lotsToClaims, qToMoney } from "@/lib/units";
import { TxFeedback } from "./tx-feedback";
import { Button, Row } from "./ui";

/** Reading an account's risk is one RPC call, so this page checks the first few. The keeper service checks them all. */
const SCAN = 32;
const label = (s: string) => s[0].toUpperCase() + s.slice(1);

export function OperationsPanel({ engine, m, readUnavailable = false }: { engine: Address; m: MarketSnapshot; readUnavailable?: boolean }) {
  const owner = useOwner(), tx = useTx(), s = m.settlement, participants = Number(m.participants);
  const busy = tx.state.status === "pending" || tx.state.status === "sent", ready = !!owner.address && !busy && !readUnavailable;
  const work = useQuery({ queryKey: ["upkeep", engine, owner.address], refetchInterval: 12_000, queryFn: async () => {
    const [due, earnings] = await Promise.all([dueWork(engine, m), owner.address ? keeperEarnings(engine, owner.address) : 0n]);
    return { due, earnings };
  } });
  const risky = useQuery({ queryKey: ["liquidation-candidates", engine], refetchInterval: 20_000, enabled: m.listing.deploymentCapX > 1n && !m.halted && participants > 0, queryFn: () => liquidatable(engine, participants, SCAN) });
  const run = (call: Parameters<typeof tx.run>[1][number]) => owner.address && tx.run(owner.address, [call]);
  return <section className="p-4" aria-label="Permissionless operations">
    <h3 className="text-base font-semibold">Market upkeep</h3>
    <p className="mt-2 max-w-2xl text-sm text-fg-3">Anyone can advance due accounting and settlement work. Eros runs a keeper that does it; these buttons work without it. Each one is a single transaction paid from your XLM.</p>
    <dl className="my-4 max-w-xl"><Row k="Snapshot progress" v={`${s.snapshotCursor} / ${s.accountCount}`} /><Row k="Payout progress (scan + allocation)" v={`${s.payoutCursor} / ${2n * BigInt(s.accountCount)}`} />
      <Row k="Keeper earnings" v={work.data ? qToMoney(work.data.earnings * 10n ** 18n).usdc : "…"} /></dl>
    {work.isError ? <p className="text-sm text-ask">Upkeep checks failed. <button className="underline" onClick={() => work.refetch()}>Retry</button></p>
      : !work.data ? <p role="status" className="text-sm text-fg-3">Checking what is due…</p>
      : <div className="flex flex-wrap gap-2">
        {work.data.due.map((c) => <Button key={c.functionName} disabled={!ready} onClick={() => run(c)}>{label(c.label)}</Button>)}
        {work.data.earnings > 0n && <Button disabled={!ready} onClick={() => run({ address: engine, functionName: "withdrawKeeper", label: "collect keeper earnings" })}>Collect keeper earnings</Button>}
        {!work.data.due.length && !work.data.earnings && <p className="text-sm text-fg-3">Nothing is due right now.</p>}
      </div>}
    {risky.isError && <p className="mt-3 text-sm text-ask">Accounts could not be checked for liquidation.</p>}
    {!!risky.data?.length && <div className="mt-6"><h3 className="mb-2 text-base">Accounts below their margin</h3>{risky.data.map((v) => {
      const partner = risky.data.find((p) => p.trader !== v.trader && p.positionLots * v.positionLots < 0n)?.trader ?? 0, size = v.positionLots < 0n ? -v.positionLots : v.positionLots;
      return <div key={v.trader} className="hair-b flex flex-wrap items-center justify-between gap-3 py-2 text-sm"><span>Account {v.trader} · {lotsToClaims(v.positionLots)} claims · mode {v.mode}</span><Button disabled={!ready} onClick={() => run(liquidate(engine, v.trader, size, partner))}>Process liquidation</Button></div>;
    })}</div>}
    {participants > SCAN && <p className="mt-3 text-xs text-fg-3">This page checks the first {SCAN} of {participants} accounts for liquidation.</p>}
    <TxFeedback state={tx.state} />
  </section>;
}

"use client";
import { useMarginPrices } from "@/lib/use-margin-prices";
import type { MarketSnapshot, TraderSnapshot } from "@/lib/stellar/reads";
import { fmtDuration, qToMoney, tickToPrice } from "@/lib/units";
import { HEALTH } from "@/lib/enums";
import { Chip, Row } from "./ui";

export function RiskPanel({ m, t }: { m: MarketSnapshot; t?: TraderSnapshot }) {
  const p = t?.account?.preview, r = t?.account?.riskView;
  const backed = p ? p.e0Q >= 0n && p.e1Q >= 0n : false;
  const prices = useMarginPrices(m, t);
  const max = p ? [p.imQ, p.mmQ, p.markEquityQ, 1n].reduce((a, b) => a > b ? a : b) * 12n / 10n : 1n;
  const pct = (v: bigint) => Math.max(0, Math.min(100, Number(v * 10000n / max) / 100));
  return <section className="grid gap-5 p-4 sm:grid-cols-2" aria-label="Market risk">
    <div><h3 className="mb-2 text-base font-semibold">Position health</h3>
      {!p ? <p className="text-sm text-fg-3">Fund a market to see account margin and health.</p> : <>
        {backed ? <Chip>Fully backed · no price liquidation</Chip> : !p.id.markAvailable ? <p className="text-sm text-fg-3">Mark unavailable; margin estimates are paused.</p> : <>
          <p className="mb-2 text-sm text-signal-text">{HEALTH[p.status]}{r?.graceActive ? ` · grace remaining ${fmtDuration(r.graceEndsAt - m.risk.asOfTime)}` : ""}</p>
          <div className="relative mb-2 h-4 bg-press" role="img" aria-label={`Equity ${qToMoney(p.markEquityQ).usdc}, maintenance ${qToMoney(p.mmQ).usdc}, initial margin ${qToMoney(p.imQ).usdc}`}>
            <div className="h-full bg-bid" style={{ width: `${pct(p.markEquityQ)}%` }} />
            <span className="absolute top-0 h-full w-0.5 bg-ask" style={{ left: `${pct(p.mmQ)}%` }} /><span className="absolute top-0 h-full w-0.5 bg-fg" style={{ left: `${pct(p.imQ)}%` }} />
          </div><p className="text-xs text-fg-3">Orange: maintenance · Dark: initial margin</p>
        </>}
        {(p.status >= 2 || (m.risk.secsToT <= 45000n && !backed)) && <p role="alert" className="mt-3 border-l-2 border-signal pl-3 text-sm text-signal-text">Add collateral or reduce exposure. {p.status >= 3 ? "This account may be liquidatable now." : "Outstanding orders also reserve margin."} Full backing is required by T−12h.</p>}
        {prices.enabled && <dl className="mt-4">
          <Row k="Liquidation price" v={prices.data ? prices.data.liquidation ? tickToPrice(prices.data.liquidation) : "None" : prices.isError ? "Unavailable" : "…"} hint="The YES price nearest to the mark at which this position falls below maintenance margin now." />
          <Row k="Initial margin price" v={prices.data ? prices.data.initial ? tickToPrice(prices.data.initial) : "None" : prices.isError ? "Unavailable" : "…"} hint="Beyond this price you can only reduce, and the grace period starts." />
          <p className="mt-2 text-xs text-fg-3">From the market&apos;s own margin rules at this moment. Both move with time, funding and premium. The mark decides, not the last trade.</p>
        </dl>}
      </>}
    </div>
    <dl><Row k="Live leverage · long / short" v={`${m.leverageCaps.long}× / ${m.leverageCaps.short}×`} /><Row k="Deployment ceiling" v={`${m.listing.deploymentCapX}×`} hint="Admission depends on current prices, risk stage and reserve coverage." /><Row k="Reserve cash" v={qToMoney(m.reserve.cashQ).usdc} /><Row k="Conservative slack NO / YES" v={`${qToMoney(m.slacks.s0).usdc} / ${qToMoney(m.slacks.s1).usdc}`} hint="Coverage measure, not LP net asset value" /><Row k="Account deficit ceiling" v={qToMoney(m.reserveCapBaseQ * 2n / 100n).usdc} /><Row k="Funding" v={m.fundingEnabled ? m.epoch.stopped ? "Stopped" : "Enabled" : "Off"} />{m.fundingEnabled && <Row k="Signed epoch rate (wad)" v={m.epoch.rate.toString()} />}<Row k="Floor sweep" v={`${m.risk.floorCursor} / ${m.risk.floorCount}`} /><Row k="Liquidation budget (lots)" v={`${m.liqBudget.remaining} / ${m.liqBudget.cap}`} /><Row k="Read at ledger" v={m.block.toString()} /></dl>
  </section>;
}

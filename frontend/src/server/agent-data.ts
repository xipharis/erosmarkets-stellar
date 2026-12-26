// What an AI agent can find and buy: the listed markets, one market's odds, and the evidence behind one result.
// Everything is read from the chain when asked. Each part names its ledger, and old prices are marked, never passed off as live.
import { axisPair, axisVerifiedBook } from "@eros/stellar-clients/axis";
import { explorerAddress, explorerTx } from "@/config/chain";
import { axisContract, contracts, deployment, marketByEngine, markets, type MarketManifest } from "@/config/deployment";
import { ORACLE_OUTCOME, ORACLE_STATE } from "@/lib/enums";
import { hexToString } from "@/lib/hex";
import { INDEX_CARRY_SECS } from "@/lib/index-carry";
import { placeOf } from "@/lib/market-place";
import { formatAtoms, wadToPrice } from "@/lib/risk-sdk";
import { contract, marketId, readNow } from "@/lib/stellar/contracts";
import { ensureDeployment } from "@/lib/stellar/deployment-check";
import { readMarket, type MarketSnapshot } from "@/lib/stellar/market-snapshot";
import { readOracle, type OracleSnapshot } from "@/lib/stellar/oracle-reads";
import type { HistoryEvent } from "@/lib/history";
import { storedPrices, type StoredPrices } from "./price-history";
import { resolutionEvents, type StoredResolution } from "./resolution-events";
import { NotSold } from "./x402";

type Book = Pick<Awaited<ReturnType<typeof axisVerifiedBook>>, "now" | "book">;
const iso = (seconds: number | bigint) => new Date(Number(seconds) * 1000).toISOString();
const nowSeconds = () => Math.floor(Date.now() / 1000);
const HALTED = 3, FINAL = 10; // ORACLE_STATE

/** By slug or by 32-byte id, with or without 0x. */
export const findMarket = (name: string) => markets.find((m) => m.stellar.slug === name) ?? marketByEngine(name.startsWith("0x") ? name : `0x${name}`);
export const describe = (m: MarketManifest) => ({ id: m.marketId, slug: m.stellar.slug, question: m.title, endsAt: iso(m.stellar.tau), dummy: m.fixture });

// ---- Discovery (free) ----
export type MarketStatus = { status: "trading" | "awaiting_result" | "resolved" | "unknown"; prices: "live" | "stale" | "ended" | "unknown" };
async function statusOf(m: MarketManifest): Promise<MarketStatus> {
  const id = marketId(m.engine), [oracle, risk] = await Promise.all([readNow(contract("oracle").resolution(id)), readNow(contract("lens").market_risk(id))]);
  const place = placeOf(m.archived || nowSeconds() >= m.stellar.tau, oracle);
  return { status: place === "open" ? "trading" : place === "resolved" ? "resolved" : "awaiting_result",
    prices: place !== "open" ? "ended" : risk.index_available && risk.mark_available ? "live" : "stale" };
}
const STATUS_MS = 15_000;
let statuses: { until: number; all: Promise<MarketStatus[]> } | undefined;
/** Free to ask, so one read serves everybody for a few seconds. A failed read is not kept. */
function allStatuses() {
  if (!statuses || Date.now() >= statuses.until) {
    const entry = { until: Date.now() + STATUS_MS, all: Promise.all(markets.map((m) => statusOf(m).catch((): MarketStatus => {
      entry.until = 0;
      return { status: "unknown", prices: "unknown" };
    }))) };
    statuses = entry;
  }
  return statuses.all;
}
export async function listMarkets() {
  const all = await allStatuses();
  return markets.map((m, i) => ({ ...describe(m), ...all[i] }));
}
export const marketStatus = async (m: MarketManifest) => (await allStatuses())[markets.indexOf(m)];

// ---- Odds ----
export const oddsEnded = (m: MarketManifest) => new NotSold(409, `Trading in this market has ended, so it has no odds. Ask for its evidence instead: /api/agent/markets/${m.stellar.slug}/evidence`);

/** The newest usable observation of one kind. A gap in the prices is recorded on chain too, with a false flag. */
function lastPrice(prices: HistoryEvent[], kind: string, fields: { at: string; price: string; valid: string }, now: number) {
  for (const e of prices.toReversed()) {
    if (e.kind !== kind) continue;
    const p = JSON.parse(e.payload) as Record<string, unknown>;
    if (p[fields.valid] !== true) continue;
    const at = Number(p[fields.at]);
    return { price: wadToPrice(BigInt(String(p[fields.price]))), at: iso(at), ageSeconds: Math.max(0, now - at), ledger: e.block, transaction: e.txHash };
  }
  return null;
}

export function oddsView(m: MarketManifest, s: MarketSnapshot, { now, book }: Book, { prices, spanSeconds }: StoredPrices) {
  const bid = book.bids[0], ask = book.asks[0], twoSided = bid && ask && bid.priceWad < ask.priceWad;
  const mid = twoSided ? wadToPrice((bid.priceWad + ask.priceWad) / 2n) : null;
  const side = (l: typeof bid | undefined) => l ? { price: wadToPrice(l.priceWad), size: formatAtoms(l.units) } : null;
  const time = Number(s.timestamp), { indexAvailable, indexWad, markAvailable, markWad } = s.risk;
  const staleBecause = [
    ...(twoSided ? [] : ["The YES book on AXIS has no price on one side."]),
    ...(indexAvailable ? [] : ["The perpetual has no current index price."]),
    ...(markAvailable ? [] : ["The perpetual has no current mark price."]),
  ];
  return {
    market: describe(m), status: staleBecause.length ? "stale" as const : "live" as const, stale: staleBecause.length > 0, staleBecause,
    ledger: now.sequence, readAt: iso(now.time),
    // The market's own estimate of YES: halfway between the best bid and the best ask.
    probability: mid,
    axis: { token: "YES", exchange: axisContract, pair: [m.stellar.yes, deployment.risk.collateralToken], bestBid: side(bid), bestAsk: side(ask), mid },
    perp: { ledger: Number(s.block), readAt: iso(time), freshForSeconds: INDEX_CARRY_SECS,
      index: { price: indexAvailable ? wadToPrice(indexWad) : null, stale: !indexAvailable, lastObservation: lastPrice(prices, "ObservationAccepted", { at: "observedAt", price: "priceWad", valid: "depthValid" }, time) },
      mark: { price: markAvailable ? wadToPrice(markWad) : null, stale: !markAvailable, lastBookSample: lastPrice(prices, "PerpObservationRecorded", { at: "t", price: "midWad", valid: "valid" }, time) },
      historySeconds: spanSeconds },
  };
}

export async function readOdds(m: MarketManifest) {
  await ensureDeployment();
  const native = contract("native"), [s, config, vault, prices] = await Promise.all([readMarket(m.engine), readNow(native.config()), readNow(native.vault(marketId(m.engine))), storedPrices(m.engine)]);
  if (s.halted || vault.resolved || s.timestamp >= vault.scheduled_t) throw oddsEnded(m);
  return oddsView(m, s, await axisVerifiedBook(axisPair(axisContract, config, vault, "yes")), prices);
}

// ---- Evidence ----
const PATH = [null, "data_feed", "ai_panel", "committee", "public_proposal"] as const; // the oracle's `Path`
const REASON = [null, "proposal_accepted", "yes_and_no_both_rejected", "void_deadline_reached"] as const;
const outcomeOf = (n: number) => n ? ORACLE_OUTCOME[n] : null;
const hashOf = (h: string) => /^0x0+$/.test(h) ? null : h;
const usdc = (atoms: bigint) => ({ amount: formatAtoms(atoms), currency: "USDC" });

/** Only the oracle numbers outcomes this way; the engine's events use another order, so theirs are named without details. */
const step = ({ source, kind, block, timestamp, txHash, args }: StoredResolution["events"][number]) => ({ step: kind, by: source, ledger: block, at: iso(timestamp), transaction: txHash,
  ...(source === "oracle" && { ...(args.outcome !== undefined && { outcome: outcomeOf(Number(args.outcome)) }), ...(args.path !== undefined && { path: PATH[Number(args.path)] }),
    ...(args.evidenceHash !== undefined && { evidenceHash: args.evidenceHash, evidenceUri: hexToString(args.evidenceUri as `0x${string}`) || null }), ...(args.valueHash !== undefined && { valueHash: args.valueHash }) }) });

export function evidenceView(m: MarketManifest, o: OracleSnapshot, { events, through }: StoredResolution) {
  const r = o.resolution, state = Number(r.state), resolved = state === FINAL, path = PATH[Number(r.path)], a = o.assertion;
  const claim = o.claim === "0x" ? null : hexToString(o.claim);
  return {
    market: describe(m), resolved, state: ORACLE_STATE[state], outcome: resolved ? outcomeOf(r.outcome) : null, proposedOutcome: outcomeOf(r.proposed),
    ledger: Number(o.block), readAt: iso(o.now), rules: o.rules, path, decidedBecause: REASON[r.finalReason] ?? null,
    haltedAt: r.haltedAt ? iso(r.haltedAt) : null, voidDeadline: r.voidDeadline ? iso(r.voidDeadline) : null,
    evidence: { hash: hashOf(r.evidenceHash), uri: o.evidenceURI || null, feedValueHash: path === "data_feed" ? hashOf(r.valueHash) : null },
    // The full text the bond stands behind. Its keccak-256 is stored by the venue contract, so a buyer can check every word.
    claim: a && claim ? { text: claim, keccak256: `0x${Buffer.from(a.claim_hash).toString("hex")}`, assertion: r.assertionId } : null,
    bond: a ? { ...usdc(a.bond), postedBy: a.asserter, challengeEndsAt: iso(a.expires_at), settled: a.settled } : null,
    dispute: { attempts: r.attempts, disputed: r.rejectedMask !== 0 || !!a?.disputer || events.some((e) => e.kind === "Disputed"), disputedBy: a?.disputer ?? null,
      rejectedOutcomes: ORACLE_OUTCOME.filter((_, n) => n > 0 && r.rejectedMask & (1 << n)),
      tholos: o.tholos ? { contract: o.tholos.contract, case: String(o.tholos.id) } : null },
    // The network keeps events for about a week; the facts above stay readable from the contracts after that.
    timeline: { throughLedger: through, steps: events.filter((e) => e.kind !== "Redeemed" && !e.kind.endsWith("Progress")).map(step) },
    check: { oracle: contracts.oracle.address, read: "resolution(market_id)", venue: contracts.venue.address, claimRead: "claim_of(assertion_id)", oracleExplorer: explorerAddress(contracts.oracle.address), transactionExplorer: explorerTx("") },
  };
}

export const notResolved = (m: MarketManifest) => new NotSold(409, `This market is not resolved: trading runs until ${iso(m.stellar.tau)}, so there is no evidence yet.`);
export async function readEvidence(m: MarketManifest) {
  await ensureDeployment();
  const [oracle, events] = await Promise.all([readOracle(m.engine), resolutionEvents(m.engine)]);
  if (Number(oracle.resolution.state) < HALTED && !events.events.length) throw notResolved(m);
  return evidenceView(m, oracle, events);
}

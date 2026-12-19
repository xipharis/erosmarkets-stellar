// The Stellar build's `@/server/resolution-events`: each on-chain step of one market's resolution, with time and transaction.
import { contracts, marketByEngine } from "@/config/deployment";
import { engineEvents, idTopic, native, readEvents, type RawEvent } from "@/lib/stellar/chain-events";
import { rpcCall } from "@/lib/stellar/contracts";
import { shape } from "@/lib/stellar/read-shape";

export type ResolutionEvent = { source: "oracle" | "engine" | "vault"; kind: string; block: number; logIndex: number; timestamp: number; txHash: string; args: Record<string, string | number | boolean | string[]> };
export type StoredResolution = { engine: string; through: number; events: ResolutionEvent[] };

const ORACLE = new Set(["EarlyCheckRequested", "EarlyCheckCleared", "HaltRecorded", "ResolutionRequested", "ProposedL1", "ProposalRecorded", "Asserted", "Disputed", "AssertionRejected", "Finalized", "Voided"]);
const ENGINE = new Set(["MarketHalted", "OracleFinalityAccepted", "InvalidPriceCaptured", "SnapshotPreparationProgress", "PayoutPreparationProgress", "ClaimsPrepared", "ClaimsEnabled"]);
const NATIVE = new Set(["ResolutionSynced", "Redeemed"]);
const plain = (v: unknown): ResolutionEvent["args"] => JSON.parse(JSON.stringify(shape(v as object), (_, x) => typeof x === "bigint" ? x.toString() : x));
const kindOf = (e: RawEvent) => String(native(e.topics[0])).replace(/(?:^|_)(.)/g, (_, c: string) => c.toUpperCase());

type Seen = { cursor?: string; engineCursor?: string; haltLedger?: number; events: ResolutionEvent[]; through: number; at: number };
const stored = new Map<string, Seen>(), running = new Map<string, Promise<Seen>>();

async function refresh(engine: string): Promise<Seen> {
  const market = marketByEngine(engine)!, old = stored.get(engine);
  const { latestLedger, oldestLedger } = await rpcCall<{ latestLedger: number; oldestLedger: number }>("getHealth");
  // Ledgers close about every five seconds; the margin keeps the listing itself inside the range.
  const listed = latestLedger - Math.ceil((Date.now() / 1000 - market.stellar.listedAt) / 5 * 1.1) - 100;
  const start = { ledger: Math.max(oldestLedger + 10, listed) };
  const topics = [[undefined, idTopic(engine)], [undefined, idTopic(engine), undefined]];
  const page = await readEvents([{ contract: contracts.oracle.address, topics }, { contract: contracts.native.address, topics }], old?.cursor ? { cursor: old.cursor } : start);
  const events = [...(old?.events ?? [])];
  for (const [i, e] of page.events.entries()) {
    const kind = kindOf(e), source = e.contract === contracts.oracle.address ? "oracle" as const : "vault" as const;
    if (!(source === "oracle" ? ORACLE : NATIVE).has(kind)) continue;
    const { economicHaltAt, ...args } = plain(native(e.value));
    events.push({ source, kind, block: e.ledger, logIndex: i, timestamp: e.time, txHash: e.tx, args: economicHaltAt === undefined ? args : { ...args, haltedAt: economicHaltAt } });
  }
  // The engine's own steps start at the halt; before it there is only trading, which is not this page's business.
  const halts = events.filter((e) => e.kind === "HaltRecorded").map((e) => e.block);
  let engineCursor = old?.engineCursor;
  if (halts.length) {
    const own = await engineEvents(engine, engineCursor ? { cursor: engineCursor } : { ledger: Math.max(oldestLedger + 10, halts[0]) });
    engineCursor = own.cursor;
    events.push(...own.events.filter((e) => ENGINE.has(e.name)).map((e) => ({ source: "engine" as const, kind: e.name, block: e.ledger, logIndex: 100_000 + e.index, timestamp: e.time, txHash: e.tx, args: plain(e.args) })));
  }
  events.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
  const value = { cursor: page.cursor, engineCursor, events, through: page.through, at: Date.now() };
  stored.set(engine, value);
  return value;
}

export async function resolutionEvents(engine: string): Promise<StoredResolution> {
  let value = stored.get(engine);
  if (!value || Date.now() - value.at >= 10_000) {
    let job = running.get(engine);
    if (!job) { job = refresh(engine).finally(() => running.delete(engine)); running.set(engine, job); }
    const known = value;
    value = await job.catch((e) => { if (known) return known; throw e; });
  }
  return { engine, through: value.through, events: value.events };
}

// Contract events straight from the network's RPC, which keeps a week of them and answers in pages.
import { engineBatch, type EngineEvent } from "@eros/stellar-clients/events";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { contracts } from "@/config/deployment";
import { rpcCall } from "./contracts";
import { fromHex } from "./read-shape";

type Raw = { id: string; ledger: number; ledgerClosedAt: string; txHash: string; contractId: string; topic: string[]; value: string };
type Page = { events: Raw[]; cursor: string; latestLedger: number };
/** Undefined matches any topic; */
export type EventFilter = { contract: string; topics: (string | undefined)[][] };
export type From = { cursor: string } | { ledger: number };
export type RawEvent = { id: string; ledger: number; time: number; tx: string; contract: string; topics: xdr.ScVal[]; value: xdr.ScVal };

export const symbolTopic = (s: string) => nativeToScVal(s, { type: "symbol" }).toXDR("base64");
export const idTopic = (hex: string) => nativeToScVal(fromHex(hex), { type: "bytes" }).toXDR("base64");
export const addressTopic = (a: string) => nativeToScVal(a, { type: "address" }).toXDR("base64");
export const native = (v: xdr.ScVal) => scValToNative(v) as unknown;
/** A cursor starts with the ledger it has reached, in the high half of its first number. */
const cursorLedger = (cursor: string) => Number(BigInt(cursor.split("-")[0]) >> 32n);

/** Every matching event after `from`. Long ranges come back in steps, some of them empty, until the cursor reaches the newest ledger. */
export async function readEvents(filters: EventFilter[], from: From, { signal, maxPages = 40 }: { signal?: AbortSignal; maxPages?: number } = {}) {
  const events: RawEvent[] = [];
  let next = from, latest = 0, through = 0;
  for (let i = 0; i < maxPages; i++) {
    const page = await rpcCall<Page>("getEvents", { ...("ledger" in next ? { startLedger: next.ledger } : {}),
      filters: filters.map((f) => ({ type: "contract", contractIds: [f.contract], topics: f.topics.map((t) => t.map((x) => x ?? "*")) })),
      pagination: { limit: 1000, ...("cursor" in next ? { cursor: next.cursor } : {}) } }, signal);
    for (const e of page.events) events.push({ id: e.id, ledger: e.ledger, time: Date.parse(e.ledgerClosedAt) / 1000, tx: e.txHash, contract: e.contractId,
      topics: e.topic.map((t) => xdr.ScVal.fromXDR(t, "base64")), value: xdr.ScVal.fromXDR(e.value, "base64") });
    latest = page.latestLedger;
    through = Math.min(latest, cursorLedger(page.cursor));
    const stuck = "cursor" in next && next.cursor === page.cursor;
    next = { cursor: page.cursor };
    if (stuck || through >= latest) break;
  }
  return { events, cursor: (next as { cursor: string }).cursor, latest, through };
}

export type ChainEvent = EngineEvent & { id: string; ledger: number; index: number; time: number; tx: string };
/** The engine packs everything one call did into one network event; this unpacks them in order. */
export async function engineEvents(engine: string, from: From, options?: { signal?: AbortSignal; maxPages?: number }) {
  const page = await readEvents([{ contract: contracts.vault.address, topics: [[symbolTopic("engine"), idTopic(engine)]] }], from, options);
  const events: ChainEvent[] = [];
  let ledger = -1, index = 0;
  for (const e of page.events) {
    if (e.ledger !== ledger) { ledger = e.ledger; index = 0; }
    const batch = engineBatch(e.topics, e.value);
    if (!batch || `0x${batch.marketId}` !== engine) throw new Error("The RPC returned another market's events.");
    batch.events.forEach((x, i) => events.push({ ...x, id: `${e.id}:${i}`, ledger: e.ledger, index: index++, time: e.time, tx: e.tx }));
  }
  return { ...page, events };
}

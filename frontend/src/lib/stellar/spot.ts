"use client";
// The Stellar build's `@/lib/spot`: a market's YES and NO books on AXIS. The exchange's public API lists orders; it only
// suggests. What an order does is decided by the AXIS contract, and every action is simulated there before signing.
// Orders rest in the maker's own wallet: AXIS holds an allowance and moves tokens when an order fills.
import { AXIS_TESTNET, AXIS_TESTNET_API, axisCancel, axisPair, axisQuote, axisTrade, axisTransaction, type AxisCall, type AxisTrade } from "@eros/stellar-clients/axis";
import { Account, Address, Contract, rpc, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import { useQuery } from "@tanstack/react-query";
import { nativeBinding } from "@/config/native";
import { axisContract } from "@/config/deployment";
import { PublicError } from "../public-error";
import type { L2 } from "../spot-math";
import { axisFill, axisLevels, axisOrderView, reservedSpend, type AxisRow } from "./axis-math";
import { addressTopic, native, readEvents, symbolTopic } from "./chain-events";
import { callOptions, type StellarCall } from "./calls";
import { contract, latestLedger, marketId, readNow, usdcAtoms } from "./contracts";
import { NotSent } from "./errors";
import { readNative } from "./native";
import { NETWORK_PASSPHRASE, RPC_URL } from "./network";

export type Outcome = "yes" | "no";
export type SpotOrder = { id: bigint; outcome: Outcome; isBuy: boolean; tick: number; lots: bigint };
type Balances = { usdc: bigint; yes: bigint; no: bigint };
export type SpotSnapshot = { block: bigint; issuanceOpen: boolean; resolved: boolean; takerFeeBps: { yes: bigint; no: bigint }; books: { yes: L2; no: L2 }; wallet?: Balances; orders?: SpotOrder[] };
export type SpotTrade = { outcome: Outcome; tick: number; lots: string; takerBuy: boolean; maker: string; taker: string; timestamp: number; block: number; logIndex: number; txHash: string };

if (axisContract !== AXIS_TESTNET) throw new Error("The deployment names another AXIS contract.");
const SCALE = 10n; // USDC has seven decimals, the contracts count six
const LEDGERS_PER_DAY = 17_280, MAX_ALLOWANCE_LEDGERS = 180 * LEDGERS_PER_DAY;
const time = (s: string | undefined) => s ? Date.parse(`${s.replace(" ", "T")}Z`) / 1000 : 0;

type ApiOrder = { id: string; status: string; owner: string; selling: string; buying: string; price: string; amount: string; backed: string; expires?: string; cursor: string };
async function apiOrders(filter: [string, string][]): Promise<AxisRow[]> {
  const out: AxisRow[] = [];
  for (let cursor = "", page = 0; page < 10; page++) {
    const r = await fetch(`${AXIS_TESTNET_API}/order?${new URLSearchParams([...filter, ["limit", "200"], ...(cursor ? [["cursor", cursor]] : [])])}`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new PublicError(r.status === 429 ? "AXIS is busy. Retrying." : "AXIS did not answer.");
    const rows = await r.json() as ApiOrder[];
    if (!Array.isArray(rows)) throw new PublicError("AXIS sent an unexpected answer.");
    for (const o of rows) if (o.status === "ACTIVE") out.push({ id: BigInt(o.id), owner: o.owner, selling: o.selling, buying: o.buying, price: BigInt(o.price), amount: BigInt(o.amount), backed: BigInt(o.backed), expires: time(o.expires) });
    if (rows.length < 200) break;
    cursor = rows.at(-1)!.cursor;
  }
  return out;
}

export async function readSpot(engine: string, owner: string | undefined, _block?: bigint): Promise<SpotSnapshot | undefined> {
  const b = nativeBinding(engine);
  if (!b) return undefined;
  const pairOf = (token: string) => apiOrders([["asset", token], ["asset", b.collateral]]);
  const [pairs, yes, no, usdc] = await Promise.all([readNative(engine, owner), pairOf(b.yesToken), pairOf(b.noToken), owner ? usdcAtoms(owner) : 0n]);
  if (!pairs) return undefined;
  const now = Date.now() / 1000, live = (rows: AxisRow[], token: string) => rows.filter((o) => (!o.expires || o.expires > now) && [o.selling, o.buying].includes(token) && [o.selling, o.buying].includes(b.collateral));
  const rows = { yes: live(yes, b.yesToken), no: live(no, b.noToken) }, token = { yes: b.yesToken, no: b.noToken };
  const book = (o: Outcome) => axisLevels(rows[o], token[o], b.collateral, SCALE, pairs.block);
  return { block: pairs.block, issuanceOpen: pairs.issuanceOpen, resolved: pairs.resolved, takerFeeBps: { yes: 0n, no: 0n }, books: { yes: book("yes"), no: book("no") },
    wallet: owner && pairs.wallet ? { usdc, yes: pairs.wallet.yes, no: pairs.wallet.no } : undefined,
    orders: owner ? (["yes", "no"] as const).flatMap((outcome) => rows[outcome].filter((o) => o.owner === owner).map((o) => ({ ...axisOrderView(o, token[outcome], b.collateral, SCALE), outcome }))) : undefined };
}
export function useSpot(engine: string, owner: string | undefined, block: bigint | undefined) {
  return useQuery({ queryKey: ["spot", engine, owner], enabled: !!nativeBinding(engine) && block !== undefined, queryFn: () => readSpot(engine, owner), refetchInterval: 8000 });
}

// AXIS records each fill as an event told from the taker's side: ["trade", selling, buying] with
// [order id, taker, maker, sold, bought, left]. RPC keeps a week of them, so the last day needs no indexer.
const history = new Map<string, { cursor: string; trades: SpotTrade[] }>();
export async function readSpotTrades(engine: string, signal?: AbortSignal) {
  const b = nativeBinding(engine)!, spanSeconds = 86_400, seen = history.get(engine);
  const sides = [b.yesToken, b.noToken].flatMap((t) => [[t, b.collateral], [b.collateral, t]]).map(([sell, buy]) => [symbolTopic("trade"), addressTopic(sell), addressTopic(buy)]);
  const page = await readEvents([{ contract: axisContract, topics: sides }], seen ? { cursor: seen.cursor } : { ledger: Number((await latestLedger()).number) - LEDGERS_PER_DAY }, { signal });
  const found = page.events.flatMap((e, i): SpotTrade[] => {
    const [selling, buying] = e.topics.slice(1).map(native) as string[], [, taker, maker, sold, bought] = native(e.value) as [bigint, string, string, bigint, bigint];
    const fill = axisFill(selling, sold, bought, b.collateral, SCALE), token = selling === b.collateral ? buying : selling;
    return fill ? [{ outcome: token === b.yesToken ? "yes" : "no", ...fill, lots: fill.lots.toString(), maker, taker, timestamp: e.time, block: e.ledger, logIndex: i, txHash: e.tx }] : [];
  });
  const since = Date.now() / 1000 - spanSeconds, trades = [...(seen?.trades ?? []), ...found].filter((t) => t.timestamp >= since);
  history.set(engine, { cursor: page.cursor, trades });
  return { through: page.through, spanSeconds, trades };
}

/** The exchange pair as the native contract defines it now. Throws once trading in the market has closed. */
async function pairNow(engine: string, side: Outcome) {
  const tokens = contract("native"), [config, vault, ledger] = await Promise.all([readNow(tokens.config()), readNow(tokens.vault(marketId(engine))), latestLedger()]);
  if (vault.resolved || ledger.timestamp >= vault.scheduled_t) throw new NotSent("Trading in this market has ended.");
  return { pair: axisPair(axisContract, config, vault, side), ledger };
}
const classic = async (owner: string, call: AxisCall, now: bigint) => {
  const server = new rpc.Server(RPC_URL), tx = axisTransaction(await server.getAccount(owner), NETWORK_PASSPHRASE, call, now, callOptions.fee);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new NotSent(/balance|allowance/i.test(sim.error) ? "Not enough tokens for this order." : "AXIS refused this order. The book may have moved: refresh and try again.");
  return { classic: rpc.assembleTransaction(tx, sim).build() };
};
/** What AXIS may already move for this wallet, and what the wallet holds, in token units. Read from the latest ledger. */
async function granted(owner: string, token: string) {
  const server = new rpc.Server(RPC_URL), who = Address.fromString(owner).toScVal();
  const read = async (fn: string, ...args: xdr.ScVal[]) => {
    const tx = new TransactionBuilder(new Account(owner, "0"), { fee: "100", networkPassphrase: NETWORK_PASSPHRASE }).setTimeout(60).addOperation(new Contract(token).call(fn, ...args)).build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result) throw new PublicError("Could not read your AXIS allowance. Try again.");
    return native(sim.result.retval) as bigint;
  };
  const [allowance, balance] = await Promise.all([read("allowance", who, Address.fromString(axisContract).toScVal()), read("balance", who)]);
  return { allowance, balance };
}
/** AXIS keeps one allowance per token for all of a wallet's orders, so a new one must still cover what already rests. */
async function allowanceFor(owner: string, selling: string, until: bigint, now: bigint, sequence: bigint) {
  const [orders, chain] = await Promise.all([apiOrders([["owner", owner]]), granted(owner, selling)]);
  const resting = orders.filter((o) => o.owner === owner && o.selling === selling);
  const last = resting.reduce((t, o) => Math.max(t, o.expires || Number.MAX_SAFE_INTEGER), Number(until));
  const ledgers = Math.min(MAX_ALLOWANCE_LEDGERS, Math.ceil((last - Number(now)) / 5) + 720);
  return { approveUntil: Number(sequence) + ledgers, reservedSpend: reservedSpend(resting.reduce((s, o) => s + o.amount, 0n), chain) };
}

const call = (label: string, build: StellarCall["build"]): StellarCall => ({ address: axisContract, functionName: "spot", label, build });
/** Take what the book offers at `limitTick` or better, up to `lots`. Whatever cannot fill is dropped. */
export const marketOrder = (engine: string, o: Outcome, buy: boolean, lots: bigint, limitTick: number, label: string) => call(label, async (by) => {
  const { pair, ledger } = await pairNow(engine, o), now = ledger.timestamp, owner = by.publicKey;
  const t: AxisTrade = { trader: owner, buy, kind: "ioc", lots, tick: limitTick, now, ...await allowanceFor(owner, buy ? pair.collateral : pair.outcome, pair.scheduledT, now, ledger.number) };
  const orders = await axisQuote(AXIS_TESTNET_API, pair, t);
  if (!orders.length) throw new NotSent("Nobody is offering this size at your price right now. Try a smaller amount or a wider slippage.");
  return classic(owner, axisTrade(pair, { ...t, orders }), now);
});
/** Rest in the book at `tick` until it fills, is cancelled, or the market's event time. */
export const limitOrder = (engine: string, o: Outcome, buy: boolean, tick: number, lots: bigint, label: string) => call(label, async (by) => {
  const { pair, ledger } = await pairNow(engine, o), now = ledger.timestamp, owner = by.publicKey;
  const nonce = BigInt(Date.now()) * 1000n + BigInt(crypto.getRandomValues(new Uint16Array(1))[0] % 1000);
  return classic(owner, axisTrade(pair, { trader: owner, buy, kind: "limit", lots, tick, now, nonce, ...await allowanceFor(owner, buy ? pair.collateral : pair.outcome, pair.scheduledT, now, ledger.number) }), now);
});
export const cancelOrders = (ids: readonly bigint[], label: string) => call(label, async (by) => classic(by.publicKey, axisCancel(axisContract, by.publicKey, ids), (await latestLedger()).timestamp));
export const split = (engine: string, atoms: bigint) => call("mint YES + NO", async (by) => ({ contract: await contract("native", by).split({ ...marketId(engine), owner: by.publicKey, receiver: by.publicKey, atoms }, callOptions) }));
export const merge = (engine: string, atoms: bigint) => call("redeem pairs", async (by) => ({ contract: await contract("native", by).merge({ ...marketId(engine), owner: by.publicKey, receiver: by.publicKey, atoms }, callOptions) }));
export const redeem = (engine: string, yes: bigint, no: bigint) => call("redeem YES/NO tokens", async (by) => ({ contract: await contract("native", by).redeem({ ...marketId(engine), owner: by.publicKey, receiver: by.publicKey, yes_atoms: yes, no_atoms: no }, callOptions) }));

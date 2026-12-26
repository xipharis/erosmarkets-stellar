// Paid data for agents: who gets data, who gets charged, and what is called live. The facilitator is a fake; the protocol
// code, prices and routes are the real ones.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { FacilitatorClient } from "@x402/core/server";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { marketByEngine, markets } from "../src/config/deployment";
import { evidenceView, findMarket, oddsView } from "../src/server/agent-data";
import { configuredShop, openShop, paymentSetup, publicUrl } from "../src/server/x402";
import { PRODUCTS, productPath, sellMarketData, type Counter } from "../src/server/x402-products";

const roles = JSON.parse(readFileSync(join(__dirname, "../../stellar/deployments/testnet.json"), "utf8")).roles as Record<string, string>;
const payTo = roles.lp, market = findMarket("btc-50k-jan22")!, DATA = { probability: "0.5" };
const url = (name: string, product = "odds") => `http://localhost${productPath(name, product)}`;

type Fake = Partial<{ valid: boolean; settles: boolean; transaction: string; settleDelay: number }>;
function fake({ valid = true, settles = true, transaction, settleDelay = 0 }: Fake = {}) {
  const calls: string[] = [];
  const facilitator: FacilitatorClient = {
    getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: "exact", network: "stellar:testnet", extra: { areFeesSponsored: true } }], extensions: [], signers: {} }),
    verify: async () => { calls.push("verify"); return valid ? { isValid: true, payer: roles.bob } : { isValid: false, invalidReason: "invalid_exact_stellar_payload" }; },
    settle: async (p) => {
      calls.push("settle");
      await new Promise((r) => setTimeout(r, settleDelay));
      const base = { network: "stellar:testnet" as const, payer: roles.bob };
      return settles ? { ...base, success: true, transaction: transaction ?? `tx-${p.payload.transaction}` } : { ...base, success: false, errorReason: "transaction_failed", transaction: "" };
    },
  };
  return { facilitator, calls };
}
async function counter(options: Fake = {}, read: () => Promise<unknown> = async () => DATA) {
  const { facilitator, calls } = fake(options);
  const shop = await openShop({ facilitator, payTo, products: Object.fromEntries(Object.keys(PRODUCTS).map((p) => [productPath(":market", p), p])) });
  let reads = 0;
  const products = Object.fromEntries(Object.entries(PRODUCTS).map(([k, p]) => [k, { ...p, read: async () => { reads++; return read(); } }]));
  const c: Counter = { shop: async () => shop, status: async () => ({ status: "trading", prices: "live" }), products };
  return { calls, reads: () => reads, c, ask: (headers: Record<string, string> = {}, name = market.stellar.slug, product = "odds") => sellMarketData(new Request(url(name, product), { headers }), name, product, c) };
}
async function payment(shop: Awaited<ReturnType<typeof counter>>, transaction = "signed-1", change: object = {}) {
  const required = decodePaymentRequiredHeader((await shop.ask()).headers.get("payment-required")!);
  return encodePaymentSignatureHeader({ x402Version: 2, resource: required.resource, accepted: { ...required.accepts[0], ...change }, payload: { transaction } });
}

test("an unpaid request gets the terms: 0.001 test USDC on Stellar testnet, to the configured account", async () => {
  const shop = await counter(), r = await shop.ask({ accept: "text/html", "user-agent": "Mozilla/5.0" });
  assert.equal(r.status, 402);
  const { accepts, resource } = decodePaymentRequiredHeader(r.headers.get("payment-required")!);
  assert.equal(accepts.length, 1);
  assert.deepEqual({ ...accepts[0] }, { scheme: "exact", network: "stellar:testnet", asset: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA", amount: "10000", payTo, maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } });
  assert.equal(resource?.url, url(market.stellar.slug));
  assert.equal((await r.json()).error, "Payment required", "JSON even for a browser");
  assert.deepEqual([shop.reads(), shop.calls], [0, []]);
});

test("a valid payment is verified, then the data is read, then it settles, and the receipt comes back", async () => {
  const order: string[] = [], shop = await counter({}, async () => { order.push(...shop.calls, "read"); return DATA; });
  const r = await shop.ask({ "payment-signature": await payment(shop) });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), DATA);
  const receipt = decodePaymentResponseHeader(r.headers.get("payment-response")!);
  assert.deepEqual([receipt.success, receipt.transaction, receipt.network], [true, "tx-signed-1", "stellar:testnet"]);
  assert.deepEqual(order, ["verify", "read"], "nothing is settled before the data exists");
  assert.deepEqual(shop.calls, ["verify", "settle"]);
});

test("an invalid or altered payment gets 402 and no data", async () => {
  const invalid = await counter({ valid: false }), r = await invalid.ask({ "payment-signature": await payment(invalid) });
  assert.equal(r.status, 402);
  assert.equal(r.headers.get("payment-response"), null);
  assert.deepEqual([invalid.reads(), invalid.calls], [0, ["verify"]]);
  for (const change of [{ amount: "1" }, { network: "stellar:pubnet" }, { payTo: roles.bob }, { asset: market.stellar.yes }]) {
    const shop = await counter(), altered = await shop.ask({ "payment-signature": await payment(shop, "signed-1", change) });
    assert.equal(altered.status, 402, JSON.stringify(change));
    assert.deepEqual([shop.reads(), shop.calls], [0, []]);
  }
  const shop = await counter();
  assert.equal((await shop.ask({ "payment-signature": "not a payment" })).status, 402);
});

test("no data is sent when the payment does not settle", async () => {
  const shop = await counter({ settles: false }), r = await shop.ask({ "payment-signature": await payment(shop) }), body = await r.json();
  assert.equal(r.status, 402);
  assert.equal(body.reason, "transaction_failed");
  assert.equal(body.probability, undefined);
});

test("a payment buys one answer, also when copies arrive together or for another product", async () => {
  const shop = await counter({ settleDelay: 20 }), header = { "payment-signature": await payment(shop) };
  const together = await Promise.all([shop.ask(header), shop.ask(header), shop.ask(header)]);
  assert.deepEqual(together.map((r) => r.status).sort(), [200, 402, 402]);
  const later = await shop.ask(header);
  assert.equal(later.status, 402);
  assert.match((await later.json()).error, /already/);
  assert.equal(shop.calls.filter((c) => c === "settle").length, 1);
  shop.c.status = async () => ({ status: "resolved", prices: "ended" });
  assert.equal((await shop.ask(header, market.stellar.slug, "evidence")).status, 402);
});

test("a facilitator that answers two payments with one transaction does not get two answers served", async () => {
  const shop = await counter({ transaction: "same" });
  assert.equal((await shop.ask({ "payment-signature": await payment(shop, "a") })).status, 200);
  const second = await shop.ask({ "payment-signature": await payment(shop, "b") });
  assert.equal(second.status, 402);
  assert.equal((await second.json()).probability, undefined);
});

test("an unknown market or product is 404 and never asks for money", async () => {
  const shop = await counter();
  for (const [name, product] of [["no-such-market", "odds"], [`0x${"00".repeat(32)}`, "odds"], [market.stellar.slug, "constructor"], [market.stellar.slug, "price"]]) {
    const r = await shop.ask({}, name, product);
    assert.equal(r.status, 404);
    assert.equal(r.headers.get("payment-required"), null);
    assert.equal((await r.json()).charged, false);
  }
  assert.equal((await shop.ask({}, market.engine)).status, 402, "the 32-byte id works as well as the slug");
  assert.equal(findMarket(market.engine.slice(2)), marketByEngine(market.engine));
});

test("a failed read is 503, is not settled, and the same payment still works afterwards", async (t) => {
  t.mock.method(console, "error", () => {});
  let broken = true;
  const shop = await counter({}, async () => { if (broken) throw new Error("RPC secret detail"); return DATA; }), header = { "payment-signature": await payment(shop) };
  const r = await shop.ask(header), body = await r.json();
  assert.equal(r.status, 503);
  assert.equal(body.charged, false);
  assert.doesNotMatch(body.error, /secret/);
  assert.deepEqual(shop.calls, ["verify"]);
  broken = false;
  assert.equal((await shop.ask(header)).status, 200);
});

test("nothing is sold when there is nothing to sell or the chain cannot be read", async () => {
  const shop = await counter();
  shop.c.status = async () => ({ status: "resolved", prices: "ended" });
  assert.equal((await shop.ask()).status, 409);
  shop.c.status = async () => ({ status: "trading", prices: "live" });
  assert.equal((await shop.ask({}, market.stellar.slug, "evidence")).status, 409);
  shop.c.status = async () => ({ status: "unknown", prices: "unknown" });
  const r = await shop.ask();
  assert.equal(r.status, 503);
  assert.equal(r.headers.get("payment-required"), null);
});

test("without a key, or with a bad receiver, payments are off and say so", async (t) => {
  assert.equal(paymentSetup({}).on, false);
  assert.equal(paymentSetup({ X402_FACILITATOR_API_KEY: "k", X402_PAY_TO: "GNOTANADDRESS" }).on, false);
  assert.equal(paymentSetup({ X402_FACILITATOR_API_KEY: "k", X402_PAY_TO: payTo }).on, true);
  const key = process.env.X402_FACILITATOR_API_KEY;
  delete process.env.X402_FACILITATOR_API_KEY;
  t.after(() => { if (key !== undefined) process.env.X402_FACILITATOR_API_KEY = key; });
  const shop = await counter();
  shop.c.shop = () => configuredShop({});
  const r = await shop.ask();
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /not set up/);
});

test("the example settings name the deployment's lp account and no key", () => {
  const example = readFileSync(join(__dirname, "../.env.example"), "utf8");
  assert.equal(/^X402_PAY_TO=(.*)$/m.exec(example)?.[1], payTo);
  assert.equal(/^X402_FACILITATOR_API_KEY=(.*)$/m.exec(example)?.[1], "");
});

test("links use the address the caller used", () => {
  const at = (headers: Record<string, string>) => publicUrl(new Request("http://localhost:3100/x", { headers }), "/y");
  assert.equal(at({}), "http://localhost:3100/y");
  assert.equal(at({ host: "eros.example", "x-forwarded-proto": "https" }), "https://eros.example/y");
  assert.equal(at({ host: "bad host" }), "http://localhost:3100/y");
});

// ---- What is called live ----
const WAD = 10n ** 18n, NOW = 1_798_230_000;
const snapshot = (on: boolean) => ({ block: 100n, timestamp: BigInt(NOW), risk: { indexAvailable: on, indexWad: on ? WAD / 2n : 0n, markAvailable: on, markWad: on ? WAD / 4n : 0n } }) as Parameters<typeof oddsView>[1];
const level = (cents: bigint) => ({ id: cents, priceWad: cents * WAD / 100n, units: 25_000_000n });
const axis = (bids: bigint[], asks: bigint[]) => ({ now: { sequence: 101, time: BigInt(NOW + 5) }, book: { bids: bids.map(level), asks: asks.map(level) } });
const observation = (kind: string, payload: object, block: number) => ({ id: `${block}`, engine: market.engine, kind, block, logIndex: 0, timestamp: String(NOW), txHash: "0x1" as const, payload: JSON.stringify(payload) });
const history = { engine: market.engine, from: 1, through: 100, spanSeconds: 86_400, prices: [
  observation("ObservationAccepted", { observedAt: String(NOW - 7200), priceWad: String(WAD / 2n), depthValid: true }, 90),
  observation("ObservationAccepted", { observedAt: String(NOW - 60), priceWad: "0", depthValid: false }, 99),
] };

test("prices the contracts no longer accept are marked stale, with the age of the last good one", () => {
  const o = oddsView(market, snapshot(false), axis([49n], [52n]), history);
  assert.deepEqual([o.status, o.stale, o.staleBecause.length], ["stale", true, 2]);
  assert.deepEqual([o.perp.index.price, o.perp.mark.price, o.perp.mark.lastBookSample], [null, null, null]);
  assert.deepEqual([o.perp.index.lastObservation?.price, o.perp.index.lastObservation?.ageSeconds], ["0.500000", 7200], "a recorded gap is not a price");
  assert.deepEqual([o.probability, o.ledger], ["0.505000", 101], "the AXIS book is its own read");
});

test("odds are live only with both prices and a two-sided, uncrossed book", () => {
  const live = oddsView(market, snapshot(true), axis([49n], [52n]), history);
  assert.deepEqual([live.status, live.perp.index.price, live.perp.mark.price, live.axis.bestBid?.size], ["live", "0.500000", "0.250000", "25.000000"]);
  for (const book of [axis([], [52n]), axis([49n], []), axis([53n], [52n])]) {
    const o = oddsView(market, snapshot(true), book, history);
    assert.deepEqual([o.status, o.probability], ["stale", null]);
  }
});

// ---- Evidence: facts of dummy-no on testnet, whose first answer was disputed and rejected ----
const ZERO = `0x${"0".repeat(64)}` as const, disputed = findMarket("dummy-no")!;
const oracle = (r: object, rest: object = {}) => ({ block: 1n, now: BigInt(NOW), rules: "r", evidenceURI: "", claim: "0x", resolution: { state: 10, outcome: 2, proposed: 2, path: 3, finalReason: 1, haltedAt: 1n, voidDeadline: 2n,
  evidenceHash: `0x${"ab".repeat(32)}`, valueHash: `0x${"cd".repeat(32)}`, attempts: 2, rejectedMask: 2, assertionId: null, ...r }, ...rest }) as unknown as Parameters<typeof evidenceView>[1];
const event = (source: "oracle" | "engine" | "vault", kind: string, args = {}) => ({ source, kind, block: 5, logIndex: 0, timestamp: NOW, txHash: "t", args });

test("evidence names the outcome, the path and the dispute, and never the engine's differently numbered outcome", () => {
  const e = evidenceView(disputed, oracle({}), { engine: disputed.engine, through: 9, events: [event("oracle", "ProposedL1", { outcome: 1, valueHash: "0x1" }), event("oracle", "Disputed"),
    event("oracle", "Finalized", { outcome: 2 }), event("engine", "OracleFinalityAccepted", { outcome: 1 }), event("vault", "Redeemed", { receiver: "G" })] });
  assert.deepEqual([e.resolved, e.outcome, e.path, e.dispute.disputed, e.dispute.rejectedOutcomes], [true, "NO", "committee", true, ["YES"]]);
  assert.equal(e.evidence.feedValueHash, null, "the rejected feed answer is not evidence for the committee's");
  assert.deepEqual(e.timeline.steps.map((s) => [s.step, "outcome" in s ? s.outcome : undefined]), [["ProposedL1", "YES"], ["Disputed", undefined], ["Finalized", "NO"], ["OracleFinalityAccepted", undefined]]);
});

test("evidence of an unresolved market says so and gives no outcome", () => {
  const e = evidenceView(disputed, oracle({ state: 6, outcome: 0, proposed: 0, path: 4, finalReason: 0, evidenceHash: ZERO, rejectedMask: 0 }), { engine: disputed.engine, through: 9, events: [] });
  assert.deepEqual([e.resolved, e.state, e.outcome, e.decidedBecause, e.evidence.hash, e.dispute.disputed], [false, "Open to proposals", null, null, null, false]);
});

test("every listed market can be found by its slug", () => { for (const m of markets) assert.equal(findMarket(m.stellar.slug), m); });

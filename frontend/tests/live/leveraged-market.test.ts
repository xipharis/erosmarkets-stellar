// A new user's journey through the leveraged market, on Stellar testnet and through the app's own transaction code: get test
// money, trade, and take everything out again.
//   npm run test:live [EROS_MARKET=<slug>]      needs a market that is open for trading
import assert from "node:assert/strict";
import { test } from "node:test";
import { requestTestXlm, xlmBalance } from "@/lib/stellar/account";
import type { StellarCall } from "@/lib/stellar/calls";
import { usdcAtoms } from "@/lib/stellar/contracts";
import { ensureDeployment } from "@/lib/stellar/deployment-check";
import { buyTestUsdc } from "@/lib/stellar/faucet";
import { readMarket, readTrader } from "@/lib/stellar/market-snapshot";
import { summarizeOrder } from "@/lib/stellar/order-summary";
import { client } from "@/lib/stellar/public-client";
import { ownerTrader } from "@/lib/stellar/trader-sdk";
import { storedPrices } from "@/server/price-history";
import { resolutionEvents } from "@/server/resolution-events";
import { engine, testWallet, usd } from "./wallet";

const { me, send } = testWallet(), sdk = ownerTrader(engine, me), LOTS = 5_000n;
const named = (c: ReturnType<typeof sdk.cancelAll>, label: string): StellarCall => ({ ...c, label });
const trader = () => readTrader(engine, me);

test("a leveraged trade costs exactly what its fills say", { timeout: 300_000 }, async (t) => {
  await t.test("the deployment runs the reviewed code", () => ensureDeployment());
  await t.test("test money arrives", async () => {
    assert.equal(await xlmBalance(me), undefined);
    await assert.rejects(send(named(sdk.withdraw(1n), "withdraw")), /does not exist on testnet yet/);
    await requestTestXlm(me);
    await send(buyTestUsdc(1000));
    assert.equal(await usdcAtoms(me), usd(1000));
  });
  await t.test("collateral moves from the wallet into one market", async () => {
    await send(named(sdk.deposit(usd(60)), "deposit"));
    await send(named(sdk.allocate(usd(50)), "add collateral"));
    const s = await trader();
    assert.deepEqual([s.wallet, s.free, s.account?.preview.cashQ], [usd(940), usd(10), usd(50) * 10n ** 18n]);
  });
  let fees = 0n;
  await t.test("a marketable order fills and says so", async () => {
    const m = await readMarket(engine), order = { kind: 1, isBuy: true, reduceOnly: false, tick: m.bestAsk, size: LOTS, maxFills: m.maxFills, expiryBlock: 0 };
    const preview = await client.readContract({ address: engine, functionName: "previewOrder", args: [(await trader()).traderId, 0, order.tick, LOTS, false] });
    assert.equal(Number(preview.rejection), 0);
    const { events } = await send(named(sdk.placeOrder(order), "place order")), told = summarizeOrder(events);
    assert.equal(told.tone, "bid");
    assert.match(told.summary, /^Filled 5(\.0+)? claims at avg 0\.\d{3}/);
    fees = events.filter((e) => e.name === "Fill").reduce((s, e) => s + (e.args.taker_fee_q as bigint), 0n);
    const p = (await trader()).account!.preview;
    assert.equal(p.positionLots, LOTS);
    // Cash paid is price times size, one USDC atom per lot and tick, plus the fee.
    assert.equal(p.cashQ, (usd(50) - BigInt(m.bestAsk) * LOTS) * 10n ** 18n - fees);
  });
  await t.test("a resting order appears, then cancels", async () => {
    const m = await readMarket(engine);
    const { events } = await send(named(sdk.placeOrder({ kind: 2, isBuy: true, reduceOnly: false, tick: m.bestBid - 20, size: LOTS, maxFills: 3, expiryBlock: Number(m.block) + 5000 }), "place post-only"));
    assert.match(summarizeOrder(events).summary, /^resting 5(\.0+)? claims/);
    const placed = events.find((e) => e.name === "OrderPlaced")!;
    await send(named(sdk.cancel(Number(placed.args.id)), "cancel"));
  });
  await t.test("the position closes and the money comes back", async () => {
    const m = await readMarket(engine);
    await send(named(sdk.placeOrder({ kind: 1, isBuy: false, reduceOnly: true, tick: m.bestBid, size: LOTS, maxFills: m.maxFills, expiryBlock: 0 }), "close position"));
    const a = (await trader()).account!;
    assert.equal(a.preview.positionLots, 0n);
    await send(named(sdk.release(a.preview.usableReleaseAtoms), "release"));
    const free = (await trader()).free;
    assert.equal(free, usd(10) + a.preview.usableReleaseAtoms);
    await send(named(sdk.withdraw(free), "withdraw"));
    const end = await trader();
    assert.deepEqual([end.free, end.wallet], [0n, usd(940) + free]);
  });
  await t.test("the charts see this account's trade", async () => {
    const h = await storedPrices(engine), kinds = new Set(h.prices.map((p) => p.kind));
    assert.deepEqual([...kinds].sort(), ["Fill", "ObservationAccepted", "PerpObservationRecorded"]);
    assert.ok(Array.isArray((await resolutionEvents(engine)).events));
  });
});

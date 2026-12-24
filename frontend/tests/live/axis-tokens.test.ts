// YES and NO tokens on Stellar testnet through the app's own transaction code: mint and redeem pairs, and trade on AXIS.
import assert from "node:assert/strict";
import { test } from "node:test";
import { requestTestXlm } from "@/lib/stellar/account";
import { buyTestUsdc } from "@/lib/stellar/faucet";
import { cancelOrders, limitOrder, marketOrder, merge, readSpot, readSpotTrades, split } from "@/lib/stellar/spot";
import { engine, testWallet, usd } from "./wallet";

const { me, send } = testWallet();

test("YES and NO tokens trade for exactly the quoted price", { timeout: 300_000 }, async (t) => {
  await requestTestXlm(me);
  await send(buyTestUsdc(1000));
  await t.test("YES tokens trade on AXIS from the same wallet", async () => {
    const before = (await readSpot(engine, me))!, ask = before.books.yes.asks[0];
    await send(marketOrder(engine, "yes", true, 3_000n, Math.min(999, ask.tick + 5), "buy YES"));
    const bought = (await readSpot(engine, me))!;
    assert.equal(bought.wallet!.yes, 3_000_000n);
    // The maker may move between our read and our order, so what we paid is checked against the fill AXIS recorded, below.
    const paid = before.wallet!.usdc - bought.wallet!.usdc;
    assert.ok(paid <= 3_000n * BigInt(ask.tick + 5), "never more than the limit price");
    await send(limitOrder(engine, "yes", false, 990, 1_000n, "place limit sell"));
    // The order rests in this wallet. Selling the rest must leave the allowance that backs it.
    await send(marketOrder(engine, "yes", false, 2_000n, Math.max(1, bought.books.yes.bids[0].tick - 5), "sell YES"));
    let mine: Awaited<ReturnType<typeof readSpot>>;
    for (let i = 0; i < 20 && !mine?.orders?.length; i++) { await new Promise((r) => setTimeout(r, 3000)); mine = await readSpot(engine, me); }
    assert.deepEqual(mine!.orders!.map(({ outcome, isBuy, tick, lots }) => ({ outcome, isBuy, tick, lots })), [{ outcome: "yes", isBuy: false, tick: 990, lots: 1_000n }]);
    assert.ok(mine!.books.yes.asks.some((l) => l.tick === 990 && l.lots >= 1_000n), "the resting order is still backed");
    await send(cancelOrders(mine!.orders!.map((o) => o.id), "cancel limit sell"));
    const own = (await readSpotTrades(engine)).trades.filter((x) => x.taker === me);
    assert.deepEqual(own.map((x) => [x.outcome, x.takerBuy, x.lots]), [["yes", true, "3000"], ["yes", false, "2000"]]);
    assert.equal(paid, 3_000n * BigInt(own[0].tick));
  });
  await t.test("a pair costs one USDC and gives it back", async () => {
    const before = (await readSpot(engine, me))!.wallet!;
    await send(split(engine, usd(7)));
    assert.deepEqual((await readSpot(engine, me))!.wallet, { usdc: before.usdc - usd(7), yes: before.yes + usd(7), no: before.no + usd(7) });
    await send(merge(engine, usd(7)));
    assert.deepEqual((await readSpot(engine, me))!.wallet, before);
  });
});

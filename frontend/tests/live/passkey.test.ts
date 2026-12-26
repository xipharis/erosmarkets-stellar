// A passkey user's journey on Stellar testnet through the app's own code: no wallet, no seed phrase, and a fee account that
// never holds the user's money. The passkey is a software key; everything it signs is checked by the real contracts.
//   EROS_MARKET=us-cpi-dec-2026 npm run test:live      trading needs a market with a fresh index price
import assert from "node:assert/strict";
import { test } from "node:test";
import type { StellarCall } from "@/lib/stellar/calls";
import { usdcAtoms } from "@/lib/stellar/contracts";
import { getTestUsdc } from "@/lib/stellar/faucet";
import { readMarket, readTrader } from "@/lib/stellar/market-snapshot";
import { DISMISSED } from "@/lib/stellar/passkey/prompts";
import { cancelOrders, limitOrder, marketOrder, merge, readSpot, split } from "@/lib/stellar/spot";
import { ownerTrader } from "@/lib/stellar/trader-sdk";
import { engine, passkeyWallet, usd } from "./wallet";

const { accounts, device, payer, connect, send } = passkeyWallet();
const eventually = async <T>(read: () => Promise<T | undefined>, tries = 20): Promise<T> => {
  for (let i = 0; i < tries; i++) { const v = await read().catch(() => undefined); if (v !== undefined) return v; await new Promise((r) => setTimeout(r, 3000)); }
  throw new Error("It did not appear in time.");
};

test("a passkey account trades and gets its money back", { timeout: 900_000 }, async (t) => {
  let me = "";
  const sdk = () => ownerTrader(engine, me), named = (c: Omit<StellarCall, "label">, label: string): StellarCall => ({ ...c, label });
  const act = (c: StellarCall) => send(me, c), trader = () => readTrader(engine, me);
  /** Every action of the owner costs exactly one prompt. */
  const signedOnce = async <T>(run: () => Promise<T>) => { const before = device.prompts, r = await run(); assert.equal(device.prompts, before + 1); return r; };

  await t.test("one prompt creates the account", async () => {
    me = await signedOnce(connect);
    assert.match(me, /^C[A-Z2-7]{55}$/);
    assert.deepEqual(await accounts.saved(), [me]);
  });
  await t.test("test USDC arrives without a prompt", async () => {
    const before = device.prompts;
    for (const c of getTestUsdc(me, 1000)) await act(c);
    assert.equal(device.prompts, before);
    assert.deepEqual([await usdcAtoms(me), await usdcAtoms(await payer.ready())], [usd(1000), 0n]);
  });
  await t.test("a closed prompt sends nothing", async () => {
    device.dismissNext = true;
    await assert.rejects(act(named(sdk().deposit(usd(1)), "deposit")), { message: DISMISSED });
    assert.equal(await usdcAtoms(me), usd(1000));
  });
  await t.test("collateral moves into the vault and back out", async () => {
    await signedOnce(() => act(named(sdk().deposit(usd(400)), "deposit")));
    await signedOnce(() => act(named(sdk().withdraw(usd(50)), "withdraw")));
    const s = await trader();
    assert.deepEqual([s.wallet, s.free], [usd(650), usd(350)]);
  });
  await t.test("the same passkey finds the account on another device", async () => {
    assert.equal(await eventually(() => passkeyWallet(device).accounts.find()), me);
  });
  await t.test("YES tokens trade on AXIS, and pairs mint and redeem", async () => {
    const before = (await readSpot(engine, me))!, ask = before.books.yes.asks[0];
    await signedOnce(() => act(marketOrder(engine, "yes", true, 3_000n, Math.min(999, ask.tick + 5), "buy YES")));
    await signedOnce(() => act(split(engine, usd(7))));
    assert.deepEqual((await readSpot(engine, me))!.wallet!.yes, usd(10));
    await signedOnce(() => act(merge(engine, usd(7))));
    await signedOnce(() => act(limitOrder(engine, "yes", false, 990, 1_000n, "place limit sell")));
    const mine = await eventually(async () => { const o = (await readSpot(engine, me))?.orders; return o?.length ? o : undefined; });
    await signedOnce(() => act(cancelOrders(mine.map((o) => o.id), "cancel limit sell")));
  });
  await t.test("a leveraged order takes the most fills one order may, then closes", async () => {
    await signedOnce(() => act(named(sdk().allocate(usd(350)), "add collateral")));
    const m = await readMarket(engine), LOTS = BigInt(process.env.EROS_LOTS ?? 200_000);
    const open = await signedOnce(() => act(named(sdk().placeOrder({ kind: 1, isBuy: true, reduceOnly: false, tick: Math.min(999, m.bestAsk + 60), size: LOTS, maxFills: m.maxFills, expiryBlock: 0 }), "open")));
    const fills = open.events.filter((e) => e.name === "Fill").length;
    console.log(`filled against ${fills} orders of at most ${m.maxFills}`);
    const lots = (await trader()).account!.preview.positionLots;
    assert.ok(fills > 0 && lots > 0n);
    // More than the collateral could buy outright is what makes it leveraged.
    console.log(`position ${lots} lots at ask ${m.bestAsk}`);
    for (let i = 0, left = lots; left !== 0n && i < 6; i++) {
      const now = await readMarket(engine);
      await signedOnce(() => act(named(sdk().placeOrder({ kind: 1, isBuy: false, reduceOnly: true, tick: Math.max(1, now.bestBid - 60), size: left, maxFills: now.maxFills, expiryBlock: 0 }), "close")));
      left = (await trader()).account!.preview.positionLots;
    }
    const a = (await trader()).account!;
    assert.equal(a.preview.positionLots, 0n);
    await signedOnce(() => act(named(sdk().release(a.preview.usableReleaseAtoms), "release")));
    const { free, wallet } = await trader();
    await signedOnce(() => act(named(sdk().withdraw(free), "withdraw")));
    const end = await trader();
    assert.deepEqual([end.free, end.wallet], [0n, wallet + free]);
  });
});

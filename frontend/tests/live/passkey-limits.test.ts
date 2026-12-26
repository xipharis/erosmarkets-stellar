// The heaviest order a passkey account can send: as many fills as one order may have, each against a different person.
// Checking a passkey signature adds to that, and the network refuses a transaction that uses too much.
//   EROS_MARKET=<slug> npm run test:live      needs a market with a fresh index price
import assert from "node:assert/strict";
import { test } from "node:test";
import { requestTestXlm } from "@/lib/stellar/account";
import type { StellarCall } from "@/lib/stellar/calls";
import { buyTestUsdc, getTestUsdc } from "@/lib/stellar/faucet";
import { readMarket, readTrader } from "@/lib/stellar/market-snapshot";
import { ownerTrader } from "@/lib/stellar/trader-sdk";
import { engine, networkLimits, passkeyWallet, testWallet, usd } from "./wallet";

const LOTS = 1_000n, passkey = passkeyWallet(), makers = Array.from({ length: 8 }, () => testWallet());
const named = (c: Omit<StellarCall, "label">, label: string): StellarCall => ({ ...c, label });
const order = (owner: string, kind: number, isBuy: boolean, tick: number, size: bigint, expiryBlock: bigint | number, maxFills: number) =>
  named(ownerTrader(engine, owner).placeOrder({ kind, isBuy, reduceOnly: false, tick, size, maxFills, expiryBlock }), `${isBuy ? "buy" : "sell"} ${size} lots`);

/** The market maker takes its quotes away for a moment when it renews them. */
async function twoSided() {
  for (let i = 0; i < 40; i++) { const m = await readMarket(engine); if (m.bestBid > 0 && m.bestAsk > 0) return m; await new Promise((r) => setTimeout(r, 3000)); }
  throw new Error("The market had no bid and ask for two minutes. Is the operator running?");
}

test("a passkey order with the most fills fits the network's limits", { timeout: 900_000 }, async () => {
  const limits = await networkLimits(), { maxFills } = await twoSided();
  console.log("network limits", limits, `at most ${maxFills} fills`);
  assert.equal(maxFills, makers.length);
  const me = await passkey.connect(), mine = (c: StellarCall) => passkey.send(me, c);
  await Promise.all([
    (async () => { for (const c of getTestUsdc(me, 100)) await mine(c); await mine(named(ownerTrader(engine, me).deposit(usd(100)), "deposit")); })(),
    ...makers.map(async ({ me: maker, send }) => {
      await requestTestXlm(maker);
      await send(buyTestUsdc(100));
      await send(named(ownerTrader(engine, maker).deposit(usd(50)), "deposit"));
    }),
  ]);
  // One at a time from here: everyone below writes to the same market.
  await mine(named(ownerTrader(engine, me).allocate(usd(100)), "add collateral"));
  for (const { me: maker, send } of makers) await send(named(ownerTrader(engine, maker).allocate(usd(50)), "add collateral"));
  // Inside the market maker's spread, so these orders are next in line.
  const rest = async (isBuy: boolean, tick: number) => { const { block } = await readMarket(engine); for (const { me: maker, send } of makers) await send(order(maker, 2, isBuy, tick, LOTS, block + 2_000n, 1)); };
  const take = async (isBuy: boolean, tick: number) => {
    const { events } = await mine(order(me, 1, isBuy, tick, LOTS * 8n, 0, maxFills));
    assert.equal(events.filter((e) => e.name === "Fill").length, maxFills);
  };
  const ask = (await twoSided()).bestAsk - 5;
  await rest(false, ask);
  await take(true, ask);
  assert.equal((await readTrader(engine, me)).account!.preview.positionLots, LOTS * 8n);
  const bid = (await twoSided()).bestBid + 5;
  await rest(true, bid);
  await take(false, bid);
  assert.equal((await readTrader(engine, me)).account!.preview.positionLots, 0n);
  for (const u of passkey.used) for (const [k, max] of Object.entries(limits)) {
    const reserved = u[k as keyof typeof limits];
    assert.ok(reserved <= max, `${u.action} reserves ${reserved} of ${max} ${k}`);
  }
});

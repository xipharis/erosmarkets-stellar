import { test } from "node:test";
import assert from "node:assert/strict";
import { planTopUp } from "../src/lib/topup-plan.ts";

// Margin grows a little every ledger, and the ticket asks the trader to agree to an exact amount. Someone who reads the
// amount, ticks the box and presses the button must not have it change under them. 1 USDC = 1e6 atoms = 1e24 Q.
const USDC = 1_000_000n, ATOM_Q = 10n ** 18n;
const order = { lots: 20_000n, tick: 510, isBuy: true, fresh: true, leverage: 3, markWad: 5n * 10n ** 17n, steady: true };
// Reference margin for 20 claims at 0.50 with 84,538 s left is 9.059078899… USDC; near there it grows about 0.00006 a second.
const engineAt = (secs) => async (add) => {
  const requiredImQ = (9_059_079n + BigInt(secs) * 60n) * ATOM_Q, eMinQ = add * ATOM_Q;
  return { rejection: 0, acceptedCapLots: eMinQ >= requiredImQ ? order.lots : 0n, eMinQ, requiredImQ };
};

test("the amount a trader agrees to holds while they read and confirm", async () => {
  const quotes = [];
  for (let secs = 0; secs <= 60; secs += 5) quotes.push(await planTopUp({ ...order, marketCashAtoms: 0n, budgetAtoms: 1000n * USDC }, engineAt(secs)));
  const amounts = [...new Set(quotes.map((q) => q.atoms))];
  assert.ok(amounts.length <= 2, `changed ${amounts.length - 1} times in a minute: ${amounts}`);
  for (const q of quotes) assert.equal(q.requiredAtoms, q.atoms);
  // Enough for the margin a minute later, and never more than fully backing the trade (20 × 0.51).
  for (const a of amounts) assert.ok(a >= 9_059_079n + 3_600n && a <= 10_200_000n, `${a}`);
});

test("a steady amount never asks for more than the wallet holds or than full backing", async () => {
  // The buffered margin is about 9.24 USDC (9.059… plus the spread and 1%): a wallet just above it is used as is.
  const tight = await planTopUp({ ...order, marketCashAtoms: 0n, budgetAtoms: 9_345_000n }, engineAt(0));
  assert.equal(tight.kind, "add");
  assert.ok(tight.atoms <= 9_345_000n);
  assert.equal((await engineAt(0)(tight.atoms)).acceptedCapLots, order.lots);
  const costly = async (add) => ({ rejection: 0, acceptedCapLots: add >= 10_190_000n ? order.lots : 0n, eMinQ: add * ATOM_Q, requiredImQ: 10_190_000n * ATOM_Q });
  const full = await planTopUp({ ...order, marketCashAtoms: 0n, budgetAtoms: 1000n * USDC }, costly);
  assert.equal(full.kind, "add");
  assert.equal((await costly(full.atoms)).acceptedCapLots, order.lots);
});

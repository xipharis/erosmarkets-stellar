import test from 'node:test';
import assert from 'node:assert/strict';
import { reservedSpend } from '../src/lib/stellar/axis-math.ts';

// Seen on testnet: 1,000 lots (1.000000 YES) were offered, then 2,000 lots were sold a few seconds later. AXIS did not
// list the first order yet, the second approval replaced the first, and the resting order was left with allowance 0.
test('an order the exchange has not listed yet keeps its allowance through the next trade', () => {
  assert.equal(reservedSpend(0n, { allowance: 1_000_000n, balance: 3_000_000n }), 1_000_000n);
});

test('listed orders are covered even when the allowance on chain ran out', () => {
  assert.equal(reservedSpend(4_000_000n, { allowance: 0n, balance: 9_000_000n }), 4_000_000n);
});

test('trading and cancelling again and again never reserves more than the wallet holds', () => {
  let allowance = 0n;
  const balance = 5_000_000n;
  // Each round offers 2,000,000 and cancels it before the exchange lists it; nothing fills.
  for (let i = 0; i < 50; i++) allowance = reservedSpend(0n, { allowance, balance }) + 2_000_000n;
  assert.equal(allowance, 7_000_000n);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BELOW_IM, BELOW_MM, coarseTicks, nearestTick } from '../src/lib/stellar/liquidation.ts';

// A made-up long: below maintenance at 0.283 and under, below initial margin at 0.340 and under.
const long = (tick) => ({ tick, status: tick <= 283 ? 3 : tick <= 340 ? 2 : 1 });
const run = async (status, mark, limit) => {
  let calls = 0;
  const evaluate = async (ticks) => { calls++; assert.ok(ticks.length <= 40, `${ticks.length} prices in one call`); return ticks.map(status); };
  return [await nearestTick(mark, limit, await evaluate(coarseTicks()), evaluate), calls];
};

test('finds the exact price in two bounded calls', async () => {
  assert.deepEqual(await run(long, 404, BELOW_MM), [283, 2]);
  assert.deepEqual(await run(long, 404, BELOW_IM), [340, 2]);
});
test('a short is liquidated above the mark', async () => {
  assert.deepEqual(await run((tick) => ({ tick, status: tick >= 717 ? 4 : 1 }), 404, BELOW_MM), [717, 2]);
});
test('no such price, and an account already below it', async () => {
  assert.deepEqual(await run((tick) => ({ tick, status: 1 }), 500, BELOW_MM), [undefined, 1]);
  const [tick] = await run((t) => ({ tick: t, status: t <= 450 ? 3 : 1 }), 400, BELOW_MM);
  assert.ok(Math.abs(tick - 400) <= 13, `${tick}`); // the mark itself is unsafe: the nearest sampled price says so
});

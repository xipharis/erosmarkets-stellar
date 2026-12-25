import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeOf, resultLabel } from '../src/lib/market-place.ts';
import { ORACLE_STATE } from '../src/lib/enums.ts';
const at = (name, outcome = 0) => { const state = ORACLE_STATE.indexOf(name); assert.notEqual(state, -1); return { state, outcome }; };

test('a market moves from the board to Closed, then to Resolution, without anyone marking it', () => {
  assert.equal(placeOf(false, at('Awaiting halt')), 'open');
  assert.equal(placeOf(false, at('Early check')), 'open'); // trading has not ended
  for (const s of ['Awaiting data feed', 'With model panel', 'Committee review', 'Open to proposals', 'Proposed', 'Disputed']) assert.equal(placeOf(false, at(s)), 'closed');
  assert.equal(placeOf(false, { state: 10, outcome: 1 }), 'resolved');
});
test('a market taken off the board by hand still moves to Resolution once it is final', () => {
  assert.equal(placeOf(true, at('Awaiting halt')), 'closed');
  assert.equal(placeOf(true, { state: 10, outcome: 2 }), 'resolved');
});
test('an unread market is never shown as resolved', () => {
  assert.equal(placeOf(false, undefined), 'open');
  assert.equal(placeOf(true, undefined), 'closed');
  assert.equal(resultLabel(undefined), 'Status unavailable');
});
test('labels name the outcome only when it is final', () => {
  assert.deepEqual([1, 2, 3].map((outcome) => resultLabel({ state: 10, outcome })), ['Resolved: YES', 'Resolved: NO', 'Resolved: INVALID']);
  assert.equal(resultLabel(at('Proposed', 1)), 'Awaiting result');
  assert.equal(resultLabel(at('Awaiting halt')), 'Not ended yet');
});

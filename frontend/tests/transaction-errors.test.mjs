import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url);
const { ContractError } = load('@eros/stellar-clients/contracts');
const { revertMessage, NotSent } = load('../src/lib/stellar/errors.ts');

test('a refused market action suggests a refresh without claiming a definite cause', () => {
  const message = revertMessage(new ContractError('BadState'));
  assert.match(message, /cannot process this action in its current state/);
  assert.match(message, /may be running its hourly update/i);
  assert.doesNotMatch(message, /0x|rollover|funds (?:lost|safe)/i);
});

test('a contract name in ordinary error text is never interpreted as a refusal', () => {
  for (const text of ['BadState', 'RPC reply mentioned Unauthorized', 'PostOnlyCrosses']) {
    assert.equal(revertMessage(new Error(text)), text);
  }
});

test('verified vault and engine errors use their contract codes', () => {
  for (const [code, expected] of [
    ['TransferFailed', /USDC transfer failed/],
    ['Unauthorized', /selected wallet/],
    ['BadUnits', /amount or input values/],
    ['Coverage', /reserve coverage/],
    ['Rejected', /risk checks did not approve/],
    ['Stale', /state changed or is no longer current/],
    ['StaleSnapshot', /market state changed while this was being prepared/],
  ]) {
    assert.match(revertMessage(new ContractError(code)), expected);
  }
});

test('unknown names and unstructured refusals preserve the original reason', () => {
  assert.equal(revertMessage(new ContractError('FutureContractError')), 'The contract refused this action (FutureContractError).');
  for (const code of ['Contract error 7', '0xdeadbeef', '0x85', '0x']) {
    assert.equal(revertMessage(new ContractError(code)), 'The network refused this action: ' + code);
  }
});

test('network failures, wallet rejection, ordinary errors and text retain their original messages', () => {
  for (const error of [new Error('Unable to reach the RPC server'), new NotSent('User declined'), new Error('Wallet disconnected')]) {
    assert.equal(revertMessage(error), error.message);
  }
  assert.equal(revertMessage('No transaction was sent'), 'No transaction was sent');
});

test('a crossing Post only order gets a plain explanation', () => {
  const message = revertMessage(new ContractError('PostOnlyCrosses'));
  assert.match(message, /Post only order must rest in the book/);
  assert.match(message, /Choose Limit or IOC/);
});

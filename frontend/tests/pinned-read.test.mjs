import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { QueryClient } from '@tanstack/react-query';
const zeroHash = `0x${'00'.repeat(32)}`;
// The code under test imports `@/lib/stellar/public-client`; load that same instance so the stubs apply to it.
const load = createRequire(import.meta.url);
const { client } = load('@/lib/stellar/public-client'), { closedLedger } = load('@/lib/stellar/contracts');
import { readPinned, pinnedReadCurrent } from '../src/lib/pinned-read.ts';

test('a slow read keeps the ledger it started from while newer ledgers arrive', async (t) => {
  // Ledgers the app has already seen, so anchoring the read needs no network.
  const seen = BigInt(Math.floor(Date.now() / 1000));
  for (const n of [100n, 101n, 102n]) closedLedger(n, seen);
  let release;
  const gate = new Promise((resolve) => { release = resolve; }), asked = [];
  t.mock.method(client, 'getBlock', async ({ blockNumber }) => { asked.push(blockNumber); await gate; return { number: blockNumber, hash: zeroHash, timestamp: BigInt(Math.floor(Date.now() / 1000)) }; });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const at = (block) => ({ queryKey: ['same'], queryFn: () => readPinned(block, async () => 'value') });
  try {
    const first = qc.fetchQuery(at(100n)), next = qc.fetchQuery(at(101n));
    release();
    const [a, b] = await Promise.all([first, next]);
    assert.equal(a, b);
    assert.equal(a.block, 100n);
    assert.ok(asked.every((block) => block === 100n));
    assert.equal(pinnedReadCurrent(a, 101n), true);
    assert.equal(pinnedReadCurrent(a, 99n), false, 'a read from a later ledger than the screen is not current');
    assert.equal(pinnedReadCurrent(a, 101n, Number(a.timestamp) * 1000 + 30_001), false, 'older than thirty seconds');
    assert.equal((await qc.fetchQuery({ ...at(102n), staleTime: 0 })).block, 102n);
  } finally { qc.clear(); }
});

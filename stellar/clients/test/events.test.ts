import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nativeToScVal, xdr } from '@stellar/stellar-sdk'
import { decodeEngineEvents, engineBatch } from '../src/events.ts'
import schema from '../src/engine-events.json' with { type: 'json' }

const tag = (name: string) => schema.findIndex((e) => e.name === name)
const b = (...parts: (number | number[])[]) => Uint8Array.from(parts.flat())
const zeros = (n: number) => Array<number>(n).fill(0)

test('a batch is decoded field by field, in order', () => {
  // Fill: maker_order u32, maker u32, taker u32, tick u16, size u64, two U256 fees in their shortest form.
  const fill = b(tag('Fill'), [7, 0, 0, 0], [2, 0, 0, 0], [1, 1, 0, 0], [0xf4, 1], [0xe8, 3, 0, 0, 0, 0, 0, 0], 0, 2, [0, 1])
  // OrderCancelled: id u32, size u64, reason.
  const cancel = b(tag('OrderCancelled'), [9, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0, 0], 3)
  assert.deepEqual(decodeEngineEvents(b([...fill], [...cancel])), [
    { name: 'Fill', args: { maker_order: 7, maker: 2, taker: 257, tick: 500, size: 1000n, maker_fee_q: 0n, taker_fee_q: 256n } },
    { name: 'OrderCancelled', args: { id: 9, size: 1n, reason: 3 } },
  ])
})

test('signed amounts keep their sign at every length', () => {
  const owner = zeros(32)
  const synced = (int: number[]) => decodeEngineEvents(b(tag('AccountSynced'), owner, int.length, int, 0, zeros(8)))[0]!.args.funding_payment_q
  assert.equal(synced([]), 0n)
  assert.equal(synced([0xff]), -1n)
  assert.equal(synced([0x80]), -128n)
  assert.equal(synced([0x80, 0x00]), 128n)
  assert.equal(synced([0x00, 0xff]), -256n)
  assert.equal(synced([...zeros(31), 0x80]), -(1n << 255n))
})

test('a batch that is cut short or unknown is refused, never guessed', () => {
  assert.throws(() => decodeEngineEvents(b(tag('Fill'), 1, 2)), /cut short/)
  assert.throws(() => decodeEngineEvents(b(250)), /Unknown engine event/)
})

test('a batch recorded on testnet reads back as published', () => {
  // Vault event 0027563923284758528-0000000000, transaction a9b1ec7e… on Stellar testnet.
  const topics = ['AAAADwAAAAZlbmdpbmUAAA==', 'AAAADQAAACCNyClw30C+zusMybZBqx7LG26w5yDnrZaMiNodxzX7Vg=='].map((x) => xdr.ScVal.fromXDR(x, 'base64'))
  const data = xdr.ScVal.fromXDR('AAAAEQAAAAEAAAABAAAADwAAAAZldmVudHMAAAAAAA0AAABIFscDLWsAAAAACAAAstNZW/AGAQABNSEELWsAAAAAPu1hAAAAAAAEAFS+f6xZ6mkdEydSiVZFUZxx+kY+9I0DsKuI79+OrETG', 'base64')
  const r = engineBatch(topics, data)!
  assert.equal(r.marketId, '8dc82970df40beceeb0cc9b641ab1ecb1b6eb0e720e7ad968c88da1dc735fb56')
  assert.deepEqual(r.events[0], { name: 'PerpObservationRecorded', args: { t: 1798112199n, mid_wad: 5n * 10n ** 17n, valid: true, basis_wad: 0n, basis_valid: true } })
  assert.equal(engineBatch([nativeToScVal('modules', { type: 'symbol' })], data), undefined)
})

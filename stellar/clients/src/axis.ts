// AXIS on testnet. Reads are unsigned simulations. The caller
// simulates on testnet, inspects authorizations, and requests wallet consent.
// https://axis.markets/docs/developers/reference/functions/
import {
  Account,
  Address,
  Contract,
  Networks,
  StrKey,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from '@stellar/stellar-sdk'
import { axisBook, summarize, type AxisOrder } from './axis-book.ts'
import { RPC_URL, USDC, USDC_CONTRACT } from './network.ts'
import { lastLedger } from './ledger.ts'

export const AXIS_TESTNET = 'CCS2SLLUZL6NTDK6FJWACLR3ZBO6I6F4C5SUYKF47GHMV576NZS5AXIS'
export const AXIS_TESTNET_API = 'https://demo-api.axis.markets'
const WAD = 10n ** 18n
const I128_MAX = (1n << 127n) - 1n

export interface AxisPair {
  axis: string
  side: 'yes' | 'no'
  outcome: string
  complement: string
  collateral: string
  scale: bigint
  scheduledT: bigint
  resolved: boolean
}

export interface AxisTrade {
  trader: string
  buy: boolean
  kind: 'limit' | 'ioc' | 'fok'
  /** Whole lots, each 1,000 six-decimal share atoms. */
  lots: bigint
  /** Six-decimal USDC atoms per lot, from 1 through 999. */
  tick: number
  /** Latest ledger timestamp in seconds. */
  now: bigint
  /** Limit orders require a distinct client nonce across all pairs. */
  nonce?: bigint
  /** Resting order expiry defaults to the scheduled halt. */
  expires?: bigint
  /** Maker order IDs, best first. An empty limit order list posts directly. */
  orders?: readonly bigint[]
  /** Replace this token's shared allowance through this ledger. Omit to use an existing approval. */
  approveUntil?: number
  /** Additional selling units reserved for existing orders across all pairs using this token. */
  reservedSpend?: bigint
}

export interface AxisCall {
  axis: string
  operation: xdr.Operation
  /** Exclusive deadline for submitting the transaction, in UNIX seconds. */
  deadline?: bigint
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function uint(v: bigint, bits: 64 | 128): bigint {
  check(typeof v === 'bigint' && v >= 0n && v < 1n << BigInt(bits), 'Invalid unsigned integer')
  return v
}

function address(id: string) {
  return Address.fromString(id).toScVal()
}

function i128(amount: bigint) {
  check(typeof amount === 'bigint' && amount >= 0n && amount <= I128_MAX, 'Invalid token amount')
  return nativeToScVal(amount, { type: 'i128' })
}

function invoke(axis: string, name: string, ...args: xdr.ScVal[]): AxisCall {
  check(axis === AXIS_TESTNET, 'Expected AXIS testnet')
  return { axis, operation: new Contract(axis).call(name, ...args) }
}

/** Supply config() and vault(market_id) from the same trusted native root.
 * Use the issued token address, since every market has the same two symbols. */
export function axisPair(
  axis: string,
  config: { token: string; scale: bigint },
  vault: { yes: string; no: string; target?: string | null; scheduled_t: bigint; resolved: boolean },
  side: 'yes' | 'no',
): AxisPair {
  check(side === 'yes' || side === 'no', 'Unknown outcome')
  check(axis === AXIS_TESTNET, 'Expected AXIS testnet')
  const ids = [axis, vault.yes, vault.no, config.token]
  check(
    ids.every((id) => StrKey.isValidContract(id)) && new Set(ids).size === ids.length,
    'Invalid asset pair',
  )
  check(
    vault.target && StrKey.isValidContract(vault.target) && vault.resolved === false,
    'Vault unbound or resolved',
  )
  check(typeof config.scale === 'bigint' && /^10*$/.test(String(config.scale)), 'Invalid collateral scale')
  check(uint(vault.scheduled_t, 64) > 0n, 'Invalid scheduled halt')
  return Object.freeze({
    axis,
    side,
    outcome: vault[side],
    complement: vault[side === 'yes' ? 'no' : 'yes'],
    collateral: config.token,
    scale: config.scale,
    scheduledT: vault.scheduled_t,
    resolved: vault.resolved,
  })
}

/** AXIS derives the same ID from the trader's address and a u64 nonce. */
export function axisOrderId(owner: string, nonce: bigint): bigint {
  const payload = xdr.ScVal.scvVec([address(owner), nativeToScVal(uint(nonce, 64), { type: 'u64' })])
  let id = 0n
  for (const byte of hash(payload.toXDR()).subarray(0, 16)) id = (id << 8n) | BigInt(byte)
  return id
}

function terms(pair: AxisPair, t: AxisTrade) {
  check(pair.axis === AXIS_TESTNET, 'Expected AXIS testnet')
  check(!pair.resolved && uint(t.now, 64) < pair.scheduledT, 'Trading closed')
  check(typeof t.buy === 'boolean', 'Invalid order direction')
  check(Number.isInteger(t.tick) && t.tick >= 1 && t.tick <= 999, 'Invalid tick')
  check(uint(t.lots, 64) > 0n, 'Empty order')
  const selling = t.buy ? pair.collateral : pair.outcome
  const buying = t.buy ? pair.outcome : pair.collateral
  const amount = t.lots * 1000n
  // Both Sell(outcome) and Buy(outcome) quote collateral units per share
  // unit. Convert once at the external token boundary. Never use floats.
  const cost = BigInt(t.tick) * pair.scale
  const price = cost * (WAD / 1000n)
  const spend = t.buy ? t.lots * cost : amount
  check(price >= 100n && price <= 10n ** 34n && spend <= I128_MAX, 'AXIS price or spend out of range')
  const maxPrice = t.buy ? price : (WAD * WAD) / price
  return { selling, buying, amount, price, spend, maxPrice }
}

function ids(values: readonly bigint[]) {
  check(new Set(values).size === values.length, 'Duplicate order ID')
  return values.map((v) => nativeToScVal(uint(v, 128), { type: 'u128' }))
}

function approval(asset: string, amount: bigint, liveUntil: number) {
  check(
    Number.isInteger(liveUntil) && liveUntil >= (amount === 0n ? 0 : 1) && liveUntil <= 0xffff_ffff,
    'Invalid allowance ledger',
  )
  return nativeToScVal(
    { amount, asset, live_until: liveUntil },
    {
      type: { amount: ['symbol', 'i128'], asset: ['symbol', 'address'], live_until: ['symbol', 'u32'] },
    },
  )
}

/** Build a trade with the user's price limit. An exact approval bounds total
 * spending. A shared allowance also exposes reservedSpend to per-fill rounding.
 * Check axisVerifiedQuote and inspect simulation before signing. */
export function axisTrade(pair: AxisPair, t: AxisTrade): AxisCall {
  const { selling, buying, amount, price, spend } = terms(pair, t)
  const limit = t.kind === 'limit'
  check(limit || t.kind === 'ioc' || t.kind === 'fok', 'Invalid order kind')
  const orders = t.orders ?? []
  check(orders.length <= 19, 'Too many maker IDs')
  check(limit || orders.length > 0, 'A taker needs maker orders')
  check(!limit || t.nonce !== undefined, 'A limit needs a unique nonce')
  const deadline = uint(t.expires ?? pair.scheduledT, 64)
  check(deadline > t.now && deadline <= pair.scheduledT, 'Invalid trade expiry')
  check(t.reservedSpend === undefined || t.approveUntil !== undefined, 'Reserved spend needs an approval')
  const allowance = spend + uint(t.reservedSpend ?? 0n, 128)
  check(allowance <= I128_MAX, 'Allowance overflow')
  const op = invoke(
    pair.axis,
    'trade',
    xdr.ScVal.scvU32(t.buy ? 2 : 1),
    xdr.ScVal.scvU32(limit ? 1 : t.kind === 'ioc' ? 2 : 3),
    address(t.trader),
    i128(amount),
    address(selling),
    address(buying),
    i128(price),
    xdr.ScVal.scvVec(ids(orders)),
    nativeToScVal(limit ? uint(t.nonce!, 64) : 0n, { type: 'u64' }),
    nativeToScVal(limit ? deadline : 0n, { type: 'u64' }),
    t.approveUntil === undefined ? xdr.ScVal.scvVoid() : approval(selling, allowance, t.approveUntil),
  )
  return { ...op, deadline }
}

/** Remove only the specified orders. A shared allowance remains intact. */
export function axisCancel(axis: string, owner: string, orderIds: readonly bigint[]): AxisCall {
  check(orderIds.length > 0 && new Set(orderIds).size === orderIds.length, 'Missing or repeated order ID')
  const updates = orderIds.map((id) =>
    nativeToScVal(
      { amount: 0n, expires: 0n, id: uint(id, 128), price: 0n },
      {
        type: {
          amount: ['symbol', 'i128'],
          expires: ['symbol', 'u64'],
          id: ['symbol', 'u128'],
          price: ['symbol', 'i128'],
        },
      },
    ),
  )
  return invoke(axis, 'update', address(owner), xdr.ScVal.scvVec(updates), xdr.ScVal.scvVec([]))
}

/** Revokes the whole asset allowance for AXIS, across all pairs. */
export function axisRevoke(pair: AxisPair, owner: string, buy: boolean): AxisCall {
  const asset = buy ? pair.collateral : pair.outcome
  return invoke(
    pair.axis,
    'update',
    address(owner),
    xdr.ScVal.scvVec([]),
    xdr.ScVal.scvVec([approval(asset, 0n, 0)]),
  )
}

/** Explicit sponsorship only. Read config().market_listing_fee and market()
 * first. A signed subsidize burns XRF, even if the pair is already open. */
export function axisSubsidize(pair: AxisPair, sponsor: string, xrfUnits: bigint): AxisCall {
  check(!pair.resolved && xrfUnits > 0n, 'Positive XRF sponsorship required for an open market')
  return {
    ...invoke(
      pair.axis,
      'subsidize',
      address(sponsor),
      address(pair.outcome),
      address(pair.collateral),
      i128(xrfUnits),
    ),
    deadline: pair.scheduledT,
  }
}

export function axisConfig(axis: string) {
  return invoke(axis, 'config')
}
export function axisFrozen(axis: string) {
  return invoke(axis, 'frozen')
}
export function axisMarket(pair: AxisPair) {
  return invoke(pair.axis, 'market', address(pair.outcome), address(pair.collateral))
}
export function axisRequote(pair: AxisPair) {
  return invoke(pair.axis, 'requote', address(pair.outcome), address(pair.collateral))
}
export function axisOrder(axis: string, id: bigint) {
  return invoke(axis, 'order', nativeToScVal(uint(id, 128), { type: 'u128' }))
}

/** Ask the public REST quote service only for candidate IDs on the direct
 * pair. The user's token addresses, limit and quantities remain authoritative. */
export async function axisQuote(
  api: string,
  pair: AxisPair,
  t: AxisTrade,
  get: typeof fetch = fetch,
): Promise<bigint[]> {
  check(api === AXIS_TESTNET_API && pair.axis === AXIS_TESTNET, 'Expected AXIS testnet')
  const { selling, buying, amount, maxPrice } = terms(pair, t)
  const direction = t.buy ? 'strict_receive' : 'strict_send'
  const url = new URL('/quote', api)
  url.search = new URLSearchParams({
    sellingAsset: selling,
    buyingAsset: buying,
    direction,
    amount: String(amount),
    direct: 'true',
    maxPrice: String(maxPrice),
  }).toString()
  const response = await get(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
  check(response.ok, 'AXIS quote request failed')
  const quote = await response.json()
  if (quote.status === 'unfeasible') return []
  check(
    quote.status === 'success' &&
      quote.direction === direction &&
      quote.sellingAsset === selling &&
      quote.buyingAsset === buying,
    'Unexpected AXIS quote',
  )
  const path = quote.paths?.[0]?.path
  check(
    Array.isArray(path) && path.length === 1 && path[0].selling === selling && path[0].buying === buying,
    'Expected the direct pair',
  )
  const worst: unknown = path[0].worstPrice
  check(
    typeof worst === 'string' && /^[1-9][0-9]{0,38}$/.test(worst) && BigInt(worst) <= maxPrice,
    'Quote exceeds the price limit',
  )
  const orders: unknown = path[0].orders
  check(Array.isArray(orders) && orders.length > 0 && orders.length <= 19, 'Invalid candidate list')
  const result = orders.map((id) => {
    check(typeof id === 'string' && /^[0-9]{1,39}$/.test(id), 'Invalid candidate ID')
    return uint(BigInt(id), 128)
  })
  check(new Set(result).size === result.length, 'Duplicate candidate ID')
  return result
}

/** Call server.prepareTransaction(tx) and inspect the simulated auth tree
 * before authorizing. Time bounds also cover IOC/FOK which ignore expires. */
export function axisTransaction(
  source: Account,
  passphrase: string,
  call: AxisCall,
  now: bigint,
  fee: string,
): Transaction {
  check(call.axis === AXIS_TESTNET && passphrase === Networks.TESTNET, 'Expected AXIS testnet')
  const end = uint(now, 64) + 120n
  const last = call.deadline !== undefined && call.deadline <= end ? call.deadline - 1n : end
  check(last > now && last <= BigInt(Number.MAX_SAFE_INTEGER), 'Transaction deadline passed')
  return new TransactionBuilder(source, { networkPassphrase: passphrase, fee })
    .setTimebounds(0, Number(last))
    .addOperation(call.operation)
    .build()
}

// Read all dependencies at one ledger. REST supplies candidate IDs only.
// The default RPC is pinned to Stellar testnet. The transport seam is for tests.
type Stamp = { sequence: number; time: bigint }
type Entry = { ledger: number; value: unknown }
type OrderStorage = {
  until: Map<bigint, number>
  lines: Map<string, { available: bigint; room: bigint }>
}
type Source = {
  latest(): Promise<Stamp>
  read(contract: string, method: string, ...args: (string | bigint)[]): Promise<Entry>
  cache(asset: string): Promise<Entry>
  storage(rows: Order[]): Promise<Entry>
}
export interface AxisReadOptions {
  /** IDs from caller-managed discovery can replace the API, including during an outage. */
  ids?: readonly bigint[]
  get?: typeof fetch
  source?: Source
  clock?: () => bigint
}

function testnetSource(): Source {
  const server = new rpc.Server(RPC_URL, { timeout: 10_000 })
  const sender = Address.account(new Uint8Array(32)).toString()
  const keyFor = (key: xdr.ScVal, durability: xdr.ContractDataDurability) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(AXIS_TESTNET).toScAddress(),
        key,
        durability,
      }),
    )
  return {
    async latest() {
      return lastLedger((method) => server[method]() as never)
    },
    async read(contract, method, ...args) {
      const values = args.map((x) =>
        typeof x === 'string' ? address(x) : nativeToScVal(x, { type: 'u128' }),
      )
      const tx = new TransactionBuilder(new Account(sender, '0'), {
        fee: '100',
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(new Contract(contract).call(method, ...values))
        .setTimeout(60)
        .build()
      const r = await server.simulateTransaction(tx)
      check(
        rpc.Api.isSimulationSuccess(r) && r.result && !rpc.Api.isSimulationRestore(r),
        'AXIS read failed or needs restore: ' + method,
      )
      return { ledger: r.latestLedger, value: scValToNative(r.result.retval) ?? null }
    },
    async cache(asset) {
      // AXIS has no public price view. Its temporary PriceCache key is the asset address.
      const key = keyFor(address(asset), xdr.ContractDataDurability.temporary)
      const { latestLedger, entries } = await server.getLedgerEntries(key)
      const row = entries[0]
      return {
        ledger: latestLedger,
        value:
          row && (row.liveUntilLedgerSeq ?? 0) >= latestLedger && 'contractData' in row.val
            ? scValToNative(row.val.contractData.val)
            : null,
      }
    },
    async storage(rows) {
      // An order simulation can use archived data. Only live entries count.
      // Classic balances also include units locked in classic DEX offers.
      const keys: xdr.LedgerKey[] = rows.map((o) =>
        keyFor(nativeToScVal(o.id, { type: 'u128' }), xdr.ContractDataDurability.persistent),
      )
      for (const owner of new Set(rows.map((o) => o.owner))) {
        if (StrKey.isValidEd25519PublicKey(owner))
          keys.push(
            xdr.LedgerKey.trustline(
              new xdr.LedgerKeyTrustLine({
                accountId: xdr.PublicKey.publicKeyTypeEd25519(StrKey.decodeEd25519PublicKey(owner)),
                asset: USDC.toTrustLineXDRObject(),
              }),
            ),
          )
      }
      const state: OrderStorage = { until: new Map(), lines: new Map() }
      let ledger = 0
      for (let i = 0; i < keys.length; i += 100) {
        const { entries, latestLedger } = await server.getLedgerEntries(...keys.slice(i, i + 100))
        if (ledger && ledger !== latestLedger) return { ledger: -1, value: state }
        ledger = latestLedger
        for (const { val, liveUntilLedgerSeq } of entries) {
          if ('contractData' in val)
            state.until.set(scValToNative(val.contractData.key), liveUntilLedgerSeq ?? 0)
          if ('trustLine' in val) {
            const { accountId, balance, limit, ext, flags } = val.trustLine
            if (!(flags & 1)) continue
            const liabilities = 'v1' in ext ? ext.v1.liabilities : { selling: 0n, buying: 0n }
            state.lines.set(StrKey.encodeEd25519PublicKey(accountId.ed25519.value), {
              available: balance - liabilities.selling,
              room: limit - balance - liabilities.buying,
            })
          }
        }
      }
      return { ledger, value: state }
    },
  }
}

type Reader = <T>(id: string, method: string, ...args: (string | bigint)[]) => Promise<T>
type Config = { oracle: string; market_listing_fee: bigint; min_trade_size: bigint }
type Market = { base: Side; quote: Side }
type Side = { asset: string; decimals: number; listed: boolean }
type Cache = { decimals: number; timestamp: bigint; price: bigint }
type Order = Omit<AxisOrder, 'backed'> & { amount: bigint; expires: bigint }

/** Every read of one snapshot must come from the same ledger. One closes about every 5 seconds, so a read that straddles
 * the close is normal and a retry right after it has the longest possible window. */
const SNAPSHOT_TRIES = 8
/** The questions a pair's last snapshot needed. The next one asks them all at once instead of discovering them in five or
 * six rounds, so it usually fits inside one ledger. Only the questions are kept: every answer is fresh, and one that this
 * snapshot turns out not to need is ignored. Long books keep to small rounds, to spare the public RPC. */
type Questions = Map<string, () => Promise<unknown>>
const lastQuestions = new WeakMap<Source, Map<string, Questions>>()
const ASK_AT_ONCE = 48
let testnet: Source | undefined

async function snapshot<T>(
  pair: AxisPair,
  options: AxisReadOptions,
  inspect: (
    read: Reader,
    cache: () => Promise<Cache | null>,
    storage: (rows: Order[]) => Promise<OrderStorage>,
  ) => Promise<T>,
) {
  check(
    pair.axis === AXIS_TESTNET && pair.collateral === USDC_CONTRACT && pair.scale === 10n,
    'Expected AXIS and USDC on testnet',
  )
  const source = options.source ?? (testnet ??= testnetSource())
  const remembered = lastQuestions.get(source) ?? new Map<string, Questions>()
  lastQuestions.set(source, remembered)
  let questions: Questions = remembered.get(pair.outcome) ?? new Map()
  const clock = options.clock ?? (() => BigInt(Math.floor(Date.now() / 1000)))
  for (let attempt = 0; attempt < SNAPSHOT_TRIES; attempt++) {
    const ledgers = new Set<number>()
    function value<V>(entry: Entry): V {
      ledgers.add(entry.ledger)
      return entry.value as V
    }
    const answers = new Map<string, Promise<unknown>>()
    const used: Questions = new Map()
    const early = (key: string, f: () => Promise<unknown>) => {
      const answer = f()
      answer.catch(() => {}) // reported where it is used, if it is
      answers.set(key, answer)
      return answer
    }
    const ask = <V>(key: string, f: () => Promise<V>) => {
      used.set(key, f)
      return (answers.get(key) ?? early(key, f)) as Promise<V>
    }
    if (questions.size <= ASK_AT_ONCE) for (const [key, f] of questions) early(key, f)
    const read: Reader = async <V>(id: string, method: string, ...args: (string | bigint)[]) =>
      value<V>(await ask([id, method, ...args].join(), () => source.read(id, method, ...args)))
    const cache = async () => value<Cache | null>(await ask('cache', () => source.cache(pair.collateral)))
    const storage = async (rows: Order[]) =>
      rows.length
        ? value<OrderStorage>(await ask('storage,' + rows.map((o) => `${o.id}:${o.owner}`).join(), () => source.storage(rows)))
        : { until: new Map(), lines: new Map() }
    const [frozen, result] = await Promise.all([
      read<boolean>(pair.axis, 'frozen'),
      inspect(read, cache, storage),
    ])
    check(frozen === false, 'AXIS frozen')
    const now = await ask('latest', () => source.latest())
    questions = used
    remembered.set(pair.outcome, used)
    const age = clock() - now.time
    check(age >= -5n && age <= 20n, 'Stale AXIS ledger')
    check(!pair.resolved && now.time < pair.scheduledT, 'Trading closed')
    if (ledgers.size === 1 && ledgers.has(now.sequence)) return { result, now }
  }
  throw Error('AXIS reads crossed ledgers, retry the snapshot')
}

/** Plan only missing listings. Each returned unsigned operation spends the current
 * listing fee in XRF if separately signed. Recheck before resubmitting. */
export async function axisListings(
  yes: AxisPair,
  no: AxisPair,
  sponsor: string,
  options: AxisReadOptions = {},
): Promise<AxisCall[]> {
  check(
    yes.side === 'yes' &&
      no.side === 'no' &&
      no.axis === yes.axis &&
      no.collateral === yes.collateral &&
      no.outcome === yes.complement &&
      yes.outcome === no.complement &&
      no.outcome !== yes.outcome &&
      no.scheduledT === yes.scheduledT &&
      !no.resolved,
    'Invalid YES/NO pair',
  )
  const pairs = [yes, no]
  const { result } = await snapshot(yes, options, async (read) => {
    const [cfg, ...markets] = await Promise.all([
      read<Config>(yes.axis, 'config'),
      ...pairs.map((p) => read<Market | null>(p.axis, 'market', p.outcome, p.collateral)),
    ])
    return pairs.flatMap((p, i) =>
      markets[i] === null ? [axisSubsidize(p, sponsor, cfg.market_listing_fee)] : [],
    )
  })
  return result
}

async function candidates(pair: AxisPair, options: AxisReadOptions) {
  const ids = new Set<bigint>()
  if (options.ids) {
    check(options.ids.length <= 200, 'Too many AXIS order IDs')
    for (const id of options.ids) ids.add(uint(id, 128))
    return [...ids]
  }
  const url = new URL('/order', AXIS_TESTNET_API)
  url.searchParams.append('asset', pair.outcome)
  url.searchParams.append('asset', pair.collateral)
  url.searchParams.set('limit', '50')
  const get = options.get ?? fetch
  const seen = new Set<string>()
  const signal = AbortSignal.timeout(10_000)
  for (let page = 0; page <= 4; page++) {
    const response = await get(url, { redirect: 'error', signal })
    check(response.ok, 'AXIS order API unavailable')
    const rows = await response.json()
    check(
      Array.isArray(rows) && rows.length <= 50 && (page < 4 || rows.length === 0),
      'Unexpected or oversized AXIS page',
    )
    for (const row of rows) {
      check(typeof row?.id === 'string' && /^[0-9]{1,39}$/.test(row.id), 'Invalid AXIS order ID')
      ids.add(uint(BigInt(row.id), 128))
    }
    if (rows.length < 50) break
    const cursor = rows.at(-1).cursor
    check(
      typeof cursor === 'string' && cursor.length > 0 && cursor.length <= 128 && !seen.has(cursor),
      'Bad AXIS cursor',
    )
    seen.add(cursor)
    url.searchParams.set('cursor', cursor)
  }
  return [...ids]
}

/** Conservative executable depth at one ledger. Verify all unique candidate IDs,
 * ignore wrong pairs and missing orders, then allocate each wallet's funding once. */
export async function axisVerifiedBook(pair: AxisPair, options: AxisReadOptions = {}) {
  const ids = await candidates(pair, options)
  const { result, now } = await snapshot(pair, options, async (read, cache, storage) => {
    const { axis, outcome, collateral } = pair
    const [market, price, decimals, tokenDecimals, authorized] = await Promise.all([
      read<Market | null>(axis, 'market', outcome, collateral),
      cache(),
      read<Config>(axis, 'config').then((cfg) => read<number>(cfg.oracle, 'decimals')),
      read<number>(outcome, 'decimals'),
      read<boolean>(collateral, 'authorized', axis),
    ])
    // A maker's USDC passes through AXIS before it reaches a selling taker.
    check(authorized === true, 'AXIS is not authorized to receive USDC')
    check(
      market &&
        [market.base, market.quote].some((s) => s.asset === collateral && s.listed && s.decimals === 7) &&
        [market.base, market.quote].some((s) => s.asset === outcome) &&
        tokenDecimals === 6,
      'Invalid AXIS market',
    )
    check(
      price && price.decimals === decimals && price.price > 0n && typeof price.timestamp === 'bigint',
      'Missing AXIS price cache',
    )
    const rows: Order[] = []
    for (let start = 0; start < ids.length; start += 12) {
      const chunk = await Promise.all(
        ids.slice(start, start + 12).map(async (id) => {
          const o = await read<Order | null>(axis, 'order', id)
          if (o === null) return null
          check(
            o.id === id &&
              typeof o.price === 'bigint' &&
              o.price >= 100n &&
              o.price <= 10n ** 34n &&
              typeof o.amount === 'bigint' &&
              o.amount > 0n &&
              o.amount <= I128_MAX &&
              typeof o.expires === 'bigint' &&
              o.expires >= 0n,
            'Invalid AXIS order',
          )
          if (
            (o.selling === outcome && o.buying === collateral) ||
            (o.selling === collateral && o.buying === outcome)
          )
            return o
          return null
        }),
      )
      for (const row of chunk) if (row) rows.push(row)
    }
    const budget = new Map<string, bigint>()
    const distinct = [...new Map(rows.map((o) => [o.owner + o.selling, o])).entries()]
    for (let i = 0; i < distinct.length; i += 4) {
      await Promise.all(
        distinct.slice(i, i + 4).map(async ([key, { owner, selling }]) => {
          const [balance, allowance, authorized] = await Promise.all([
            read<bigint>(selling, 'balance', owner),
            read<bigint>(selling, 'allowance', owner, axis),
            read<boolean>(collateral, 'authorized', owner),
          ])
          check(typeof balance === 'bigint' && typeof allowance === 'bigint', 'Invalid AXIS backing')
          budget.set(key, authorized === true ? (balance < allowance ? balance : allowance) : 0n)
        }),
      )
    }
    return { rows, budget, price, state: await storage(rows) }
  })
  const { rows, budget, price, state } = result
  check(price.timestamp <= now.time && now.time - price.timestamp <= 259200n, 'Stale AXIS price cache')
  // Bids store the inverse price, so the lowest stored price wins on both sides.
  // Break ties by ID, independent of API ordering. A fill exceeding a maker's
  // remaining budget is skipped in full by trade(), never trimmed to fit.
  rows.sort((a, b) => (a.price === b.price ? (a.id < b.id ? -1 : 1) : a.price < b.price ? -1 : 1))
  const orders: (Order & AxisOrder)[] = []
  for (const o of rows) {
    if (o.expires !== 0n && o.expires <= now.time) continue
    if ((state.until.get(o.id) ?? 0) < now.sequence) continue
    const key = o.owner + o.selling
    const left = budget.get(key)!
    if (o.amount > left) continue
    if (StrKey.isValidEd25519PublicKey(o.owner)) {
      const line = state.lines.get(o.owner)
      if (!line) continue
      const side = o.selling === pair.collateral ? 'available' : 'room'
      const amount = side === 'available' ? o.amount : (o.amount * o.price + WAD - 1n) / WAD
      if (line[side] < amount) continue
      line[side] -= amount
    }
    budget.set(key, left - o.amount)
    orders.push({ ...o, backed: o.amount })
  }
  return { now, orders, book: axisBook(orders, pair.outcome, pair.collateral, pair.scale) }
}

/** Preview a direct take using the current on-chain terms of every candidate.
 * sold and bought are in the respective tokens' base units. Like AXIS trade(),
 * round each maker's payment up separately. Always re-simulate before signing. */
export async function axisVerifiedQuote(pair: AxisPair, t: AxisTrade, options: AxisReadOptions = {}) {
  const { buying, amount, price, spend, maxPrice } = terms(pair, t)
  const ids = options.ids ?? t.orders ?? (await axisQuote(AXIS_TESTNET_API, pair, t, options.get))
  const { now, orders: rows } = await axisVerifiedBook(pair, { ...options, ids })
  const expiry = uint(t.expires ?? pair.scheduledT, 64)
  check(expiry > now.time && expiry <= pair.scheduledT, 'Invalid trade expiry')
  const orders: bigint[] = []
  let sold = 0n
  let bought = 0n
  let worst = 0n
  for (const o of rows) {
    if (o.selling !== buying || o.owner === t.trader || o.price > maxPrice) continue
    const available = t.buy ? amount - bought : ((amount - sold) * WAD) / o.price
    const receive = available < o.amount ? available : o.amount
    if (!receive) break
    sold += (receive * o.price + WAD - 1n) / WAD
    bought += receive
    worst = o.price
    orders.push(o.id)
    if (orders.length === 19) break
  }
  // An unfilled buy limit also needs to fund its resting remainder.
  const resting = t.buy && t.kind === 'limit' ? ((amount - bought) * price + WAD - 1n) / WAD : 0n
  check(sold + resting <= spend && bought <= I128_MAX, 'AXIS quote exceeds the order budget')
  // AXIS considers a sell complete when its leftover cannot buy one more base unit.
  const complete = t.buy
    ? bought === amount
    : sold === amount || (worst > 0n && (amount - sold) * WAD < worst)
  return { now, orders, sold, bought, complete }
}

/** Mid of verified best prices and the listing's pinned depth-weighted INDEX.
 * Invalid depth returns no midpoint and an explicit zero-price gap summary. */
export async function axisIndex(
  pair: AxisPair,
  depthNLots: bigint,
  maxSpreadWad: bigint,
  options: AxisReadOptions = {},
) {
  check(pair.side === 'yes', 'INDEX requires the YES token')
  const { now, orders, book } = await axisVerifiedBook(pair, options)
  const s = summarize(book, depthNLots, maxSpreadWad)
  const bid = orders.find((o) => o.selling === pair.collateral)
  const ask = orders.find((o) => o.selling === pair.outcome)
  // Compare the unrounded prices too. Rounding in the pinned v1 rule can hide a very small cross.
  if (s.valid && bid && ask && bid.price * ask.price < WAD * WAD) {
    Object.assign(s, { valid: false, reason: 'CROSSED_BOOK', priceWad: 0n, bidWad: 0n, askWad: 0n })
  }
  const midWad = s.valid ? (book.bids[0].priceWad + book.asks[0].priceWad) / 2n : null
  return { s, midWad, now }
}

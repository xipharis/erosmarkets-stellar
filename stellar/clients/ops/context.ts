import type { contract } from '@stellar/stellar-sdk'
import { AXIS_TESTNET, axisPair, type AxisPair } from '../src/axis.ts'
import { connect, keySigner, read, type ContractName } from '../src/contracts.ts'
import { inTurn, run } from './chain.ts'
import { keys, record, type Role } from './env.ts'

export const k = keys()
export const addr = (r: Role) => k[r].publicKey()
export const at = (n: ContractName) => {
  const a = record().steps[`deploy:${n}`]?.address
  if (typeof a !== 'string') throw new Error(`${n} is not deployed: run ops/deploy.ts`)
  return a
}
export const as = <N extends ContractName>(n: N, r: Role) => connect(n, at(n), keySigner(k[r]))
/** For reads only. Without a signer a read is one request; with one, it first asks for that account's number. */
export const view = <N extends ContractName>(n: N) => connect(n, at(n))
/** Send a contract call signed by `role`, after that account's earlier ones. */
export const send = <T>(role: Role, call: () => Promise<contract.AssembledTransaction<T>>) => inTurn(addr(role), () => run(call))
export const unhex = (s: string) => new Uint8Array(Buffer.from(s, 'hex'))

export interface Market {
  slug: string; id: Uint8Array; hex: string; tau: bigint; dummy: boolean; ledger: number; manualReport: boolean
  yes: AxisPair; no: AxisPair; sourceId: Uint8Array; rulesHash: Uint8Array; depthNLots: bigint; maxSpreadWad: bigint
  /** Rehearsals only: the maker quotes around this tick instead of its inventory price. */
  rehearsalMid?: number
}

/** What the token contract fixed at listing: its settings and each market's two tokens. Read once. */
const fixed = new Map<string, Promise<unknown>>()
function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  let hit = fixed.get(key) as Promise<T> | undefined
  if (!hit) { hit = f(); fixed.set(key, hit); hit.catch(() => fixed.delete(key)) }
  return hit
}

/** Markets that are listed and open, from the deployment record and the chain. */
export async function markets(): Promise<Market[]> {
  const open = Object.entries(record().markets).filter(([, m]) => (m.tx as Record<string, string> | undefined)?.['axis-no'])
  const native = view('native'), config = await once('config', () => read(native.config()))
  return Promise.all(open.map(async ([slug, m]) => {
    const id = unhex(m.id as string), vault = await once(m.id as string, () => read(native.vault({ market_id: id })))
    const rule = JSON.parse(m.indexRules as string) as { depthNLots: string; maxSpreadWad: string }
    // Quoting and pricing stop at the scheduled end; a resolved vault only needs settling.
    const pair = (side: 'yes' | 'no') => axisPair(AXIS_TESTNET, config as never, { ...vault, resolved: false } as never, side)
    return { slug, id, hex: m.id as string, tau: BigInt(m.tau as number), dummy: m.dummy === true, ledger: Number(m.ledger), manualReport: m.manualReport === true, yes: pair('yes'), no: pair('no'),
      sourceId: unhex(m.indexSourceId as string), rulesHash: unhex(m.indexRulesHash as string), depthNLots: BigInt(rule.depthNLots), maxSpreadWad: BigInt(rule.maxSpreadWad),
      ...(m.dummy === true && m.rehearsalMid ? { rehearsalMid: Number(m.rehearsalMid) } : {}) }
  }))
}

export { ledger } from './chain.ts'

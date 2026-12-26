// Typed clients for one deployment. Reads need no signer; writes sign as `by`.
import { Keypair, contract, rpc, type Transaction } from '@stellar/stellar-sdk'
import { Client as Vault } from './gen/eros_vault/index.ts'
import { Client as Engine } from './gen/eros_engine/index.ts'
import { Client as Trade } from './gen/eros_trade/index.ts'
import { Client as Account } from './gen/eros_account/index.ts'
import { Client as Keeper } from './gen/eros_keeper/index.ts'
import { Client as Lens } from './gen/eros_lens/index.ts'
import { Client as Oracle } from './gen/eros_oracle/index.ts'
import { Client as Venue } from './gen/eros_venue/index.ts'
import { Client as Native } from './gen/eros_native/index.ts'
import { EngineError } from './gen/eros_engine/types.ts'
import { Error as OracleError } from './gen/eros_oracle/types.ts'
import { Error as VenueError } from './gen/eros_venue/types.ts'
import { Error as NativeError } from './gen/eros_native/types.ts'
import { PASSPHRASE, RPC_URL } from './network.ts'

export const CLIENTS = { vault: Vault, engine: Engine, trade: Trade, account: Account, keeper: Keeper, lens: Lens, oracle: Oracle, venue: Venue, native: Native }
export type ContractName = keyof typeof CLIENTS
export type Addresses = Record<ContractName, string>

export interface Signer { publicKey: string; signTransaction: contract.SignTransaction }
export function keySigner(k: Keypair): Signer {
  return { publicKey: k.publicKey(), signTransaction: contract.basicNodeSigner(k, PASSPHRASE).signTransaction }
}

export function connect<N extends ContractName>(name: N, contractId: string, by?: Signer, rpcUrl: string = RPC_URL) {
  const table = name === 'oracle' ? OracleError : name === 'venue' ? VenueError : name === 'native' ? NativeError : EngineError
  errorNames.set(contractId, table as unknown as Record<number, { message: string }>)
  return new CLIENTS[name]({ contractId, rpcUrl, networkPassphrase: PASSPHRASE, ...by }) as InstanceType<(typeof CLIENTS)[N]>
}

/** Leave room for the state to change between simulation and execution: another order on the book costs a little more
 * compute, and a budget with no slack would fail the whole transaction. Within the network's per-transaction limits. */
export function assembleWithMargin(tx: Transaction, sim: rpc.Api.SimulateTransactionSuccessResponse): Transaction {
  const r = sim.transactionData.build().resources
  sim.transactionData.setResources(Math.min(400_000_000, Math.ceil(r.instructions * 1.3) + 5_000_000), Math.min(200_000, r.diskReadBytes + 4_096),
    Math.min(132_096, r.writeBytes + 8_192))
  const fee = BigInt(sim.minResourceFee)
  sim.minResourceFee = String(fee + fee / 2n + 100_000n)
  sim.transactionData.setResourceFee(sim.minResourceFee)
  return rpc.assembleTransaction(tx, sim).build()
}
export function withMargin<T>(tx: contract.AssembledTransaction<T>): contract.AssembledTransaction<T> {
  const sim = tx.simulation
  if (!sim || !rpc.Api.isSimulationSuccess(sim) || !tx.built) return tx
  tx.built = assembleWithMargin(tx.built, sim)
  // The SDK signs with the resources it cached when the result was first read.
  const cache = tx as unknown as { simulationResult?: unknown; simulationTransactionData?: unknown }
  delete cache.simulationResult
  delete cache.simulationTransactionData
  return tx
}

const errorNames = new Map<string, Record<number, { message: string }>>()

export class ContractError extends Error {
  constructor(readonly code: string, readonly detail?: unknown) { super(code); this.name = 'ContractError' }
}

/** A failed simulation, named by the contract that was called. */
export function refusal(contractId: string, error: string): ContractError {
  const code = /Error\(Contract, #(\d+)\)/.exec(error)?.[1], names = errorNames.get(contractId)
  return new ContractError(code ? names?.[Number(code)]?.message ?? `Contract error ${code}` : error.split('\n')[0]!.slice(0, 200))
}

/** The value a prepared call would return. A refusal becomes a ContractError carrying the contract's own error name. */
export function valueOf<T>(tx: contract.AssembledTransaction<T>): Ok<T> {
  const refused = (tx.simulation as { error?: string } | undefined)?.error
  if (refused) throw refusal(tx.options.contractId, refused)
  return unwrap(tx.result)
}
/** Simulate a read and return its value. */
export async function read<T>(call: Promise<contract.AssembledTransaction<T>>): Promise<Ok<T>> {
  return valueOf(await call)
}
type Ok<T> = T extends contract.Result<infer V> ? V : T
export function unwrap<T>(r: T): Ok<T> {
  const x = r as unknown as { isErr?: () => boolean; unwrap?: () => unknown }
  if (typeof x?.isErr === 'function' && typeof x.unwrap === 'function') {
    if (x.isErr()) throw new ContractError('Contract error')
    return x.unwrap() as never
  }
  return r as never
}

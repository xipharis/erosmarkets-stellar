// Contracts pay rent. The programs renew themselves when half their paid time is gone, and the caller who triggers
// that pays for the whole program (about 70 XLM for the largest). The operator renews earlier, so a user never does.
//   npx tsx ops/renew.ts
import { Contract, Operation, SorobanDataBuilder, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { CLIENTS, type ContractName } from '../src/contracts.ts'
import { PASSPHRASE } from '../src/network.ts'
import { inTurn, reason, server } from './chain.ts'
import { addr, at, k, unhex } from './context.ts'
import { record } from './env.ts'
import { log, message } from './log.ts'

// Anyone may pay a contract's rent. The attestor does, because it has the fewest other transactions.
const PAYER = 'attestor' as const
const DAY = 17_280, KEEP = 120 * DAY, BELOW = 100 * DAY

async function paidUntil(key: xdr.LedgerKey) {
  const { entries, latestLedger } = await server.getLedgerEntries(key)
  const e = entries[0]
  if (!e?.liveUntilLedgerSeq) throw new Error('Contract entry not found')
  return { left: e.liveUntilLedgerSeq - latestLedger, val: e.val }
}

export async function renew() {
  const done: Record<string, { tx: string; xlm: number } | { error: string }> = {}
  for (const name of Object.keys(CLIENTS) as ContractName[]) {
    try {
      const instance = new Contract(at(name)).getFootprint(), i = await paidUntil(instance)
      const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: unhex(record().steps[`wasm:${name}`]!.hash as string) as never })), c = await paidUntil(code)
      const keys = [...(i.left < BELOW ? [instance] : []), ...(c.left < BELOW ? [code] : [])]
      if (!keys.length) continue
      done[name] = await inTurn(addr(PAYER), async () => {
        const tx = new TransactionBuilder(await server.getAccount(addr(PAYER)), { fee: '100000', networkPassphrase: PASSPHRASE }).setTimeout(120)
          .addOperation(Operation.extendFootprintTtl({ extendTo: KEEP })).setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build()).build()
        const ready = await server.prepareTransaction(tx)
        ready.sign(k[PAYER])
        const sent = await server.sendTransaction(ready), r = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 })
        return r.status === 'SUCCESS' ? { tx: sent.hash, xlm: Number(ready.fee) / 1e7 } : { error: await reason(sent.hash) }
      })
    } catch (e) { done[name] = { error: message(e) } }
  }
  return done
}

if (process.argv[1]?.endsWith('renew.ts')) log('renew', 'done', await renew())

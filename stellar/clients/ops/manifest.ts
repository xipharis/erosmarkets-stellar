// Write what the web app needs to know about one deployment: addresses, code hashes and markets. Public data only.
//   npx tsx ops/manifest.ts [--check]
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLIENTS, connect, read, type ContractName } from '../src/contracts.ts'
import { PASSPHRASE, USDC_CONTRACT } from '../src/network.ts'
import { AXIS_TESTNET } from '../src/axis.ts'
import { at } from './context.ts'
import { ROOT, record } from './env.ts'

const OUT = process.env.EROS_MANIFEST_OUT ?? join(ROOT, '../frontend/src/config/public-manifest.json')
const d = record(), hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const oracle = connect('oracle', at('oracle')), native = connect('native', at('native'))
const listed = Object.entries(d.markets).filter(([, m]) => (m.tx as Record<string, string> | undefined)?.['axis-no'])
const manifest = {
  network: d.network, passphrase: PASSPHRASE,
  contracts: Object.fromEntries((Object.keys(CLIENTS) as ContractName[]).map((n) => [n, { address: at(n), wasm: d.steps[`wasm:${n}`]!.hash as string }])),
  axis: AXIS_TESTNET,
  collateral: { address: USDC_CONTRACT, symbol: 'USDC', decimals: 6 },
  bots: d.bots ?? [],
  markets: await Promise.all(listed.map(async ([slug, m]) => {
    const id = { market_id: new Uint8Array(Buffer.from(m.id as string, 'hex')) }
    const [market, vault] = await Promise.all([read(oracle.market(id)), read(native.vault(id))])
    if (market.engine !== at('engine') || vault.target !== at('engine')) throw new Error(`${slug} is bound to another engine`)
    const spec = JSON.parse(readFileSync(join(ROOT, 'clients/ops/markets', `${slug}.json`), 'utf8')) as { short?: string; category?: string; archived?: boolean }
    return { slug, id: m.id as string, title: new TextDecoder().decode(market.listing.question), short: spec.short ?? slug, category: spec.category ?? 'Rehearsal',
      dummy: m.dummy === true, archived: spec.archived === true, tau: Number(market.listing.tau), listedAt: Number(market.listed_at), voidSecs: market.listing.void_secs, listingHash: hex(market.listing_hash), yes: vault.yes, no: vault.no,
      depthNLots: (JSON.parse(m.indexRules as string) as { depthNLots: string }).depthNLots }
  })),
}
const text = `${JSON.stringify(manifest, null, 2)}\n`
if (process.argv.includes('--check')) {
  if (readFileSync(OUT, 'utf8') !== text) { console.error('The web app describes another deployment: run ops/manifest.ts'); process.exit(1) }
  console.log('web manifest up to date')
} else { writeFileSync(OUT, text); console.log(`wrote ${manifest.markets.length} markets to ${OUT}`) }

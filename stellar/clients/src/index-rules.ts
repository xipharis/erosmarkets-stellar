import { sha256 } from '@noble/hashes/sha2.js'

/** The INDEX of a market is the price of its own YES token on AXIS. The listing pins this rule by its hash, so an
 * observation computed any other way is refused by the vault. */
export function indexRules(r: { axis: string; yes: string; collateral: string; marketId: string; depthNLots: string; maxSpreadWad: string }) {
  const text = JSON.stringify({ rule: 'eros-axis-yes-v1', network: 'stellar:testnet', axis: r.axis, yes: r.yes, collateral: r.collateral,
    marketId: r.marketId, depthNLots: r.depthNLots, maxSpreadWad: r.maxSpreadWad })
  return { text, hash: sha256(new TextEncoder().encode(text)) }
}

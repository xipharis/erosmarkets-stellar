import { Keypair } from '@stellar/stellar-sdk'

/** The bot's wallet from its secret. Refuses every key the deployment gives a role. Messages never quote the secret. */
export function botWallet(secret: string, roles: Record<string, string>): Keypair {
  let k: Keypair
  try { k = Keypair.fromSecret(secret) } catch { throw new Error('The bot key is not a Stellar secret key') }
  const role = Object.entries(roles).find(([, a]) => a === k.publicKey())?.[0]
  if (role) throw new Error(`This is the ${role} key. The bot needs a wallet of its own.`)
  return k
}

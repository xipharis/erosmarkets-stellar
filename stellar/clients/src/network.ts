// Stellar testnet. Every value here is public; nothing in this package can target mainnet.
import { Asset, Networks } from '@stellar/stellar-sdk'

export const PASSPHRASE = Networks.TESTNET
export const RPC_URL = 'https://soroban-testnet.stellar.org'
export const HORIZON_URL = 'https://horizon-testnet.stellar.org'
export const FRIENDBOT_URL = 'https://friendbot.stellar.org'

/** Circle's testnet USDC: the collateral, and a token AXIS can quote against. */
export const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5')
export const USDC_CONTRACT = USDC.contractId(PASSPHRASE)
/** The token the AXIS price oracle burns when a pair is listed (`fee_config` of the oracle in the AXIS config). */
export const XRF = new Asset('XRF', 'GCHI6I3X62ND5XUMWINNNKXS2HPYZWKFQBZZYBSMHJ4MIP2XJXSZTXRF')

/** The contracts count six-decimal atoms; Stellar assets have seven decimals. */
export const UNITS_PER_ATOM = 10n
export const ATOMS = 1_000_000n

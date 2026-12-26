// Shared testnet contracts published with smart-account-kit, the Stellar project's client for OpenZeppelin smart accounts:
// https://github.com/stellar/smart-account-kit/blob/main/docs/deployments-stellar-accounts-0.8-2026-10-25.md (account)
// https://github.com/stellar/smart-account-kit/blob/main/docs/deployments-protocol-27-2026-07-09.md (verifier)
// Both were downloaded from testnet on 2026-12-26 and hash to the values below.

/** OpenZeppelin stellar-accounts v0.8.0. Every passkey account is its own instance of this code. */
export const ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
/** Checks passkey (secp256r1) signatures for all accounts. It holds no money and has no owner. */
export const VERIFIER = { address: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F", wasm: "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76" };

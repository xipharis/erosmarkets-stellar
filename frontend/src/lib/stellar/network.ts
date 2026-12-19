import { Networks } from "@stellar/stellar-sdk";

/** This app only ever signs for the Stellar test network. */
export const NETWORK_PASSPHRASE = Networks.TESTNET;
export const NETWORK_LABEL = "Stellar testnet";
export const RPC_URL = process.env.NEXT_PUBLIC_STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const EXPLORER_URL = "https://stellar.expert/explorer/testnet";
/** App-local number for Stellar testnet, used in storage keys and wallet checks. */
export const NETWORK_ID = 5_437_732;

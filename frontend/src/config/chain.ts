import { StrKey } from "@stellar/stellar-sdk";
import manifest from "./public-manifest.json";
import { NETWORK_ID, EXPLORER_URL, NETWORK_LABEL, RPC_URL } from "@/lib/stellar/network";

// The Stellar build's `@/config/chain`. Same exports as `config/chain.ts`; always the test network.
export { EXPLORER_URL, RPC_URL };
export const chain = { id: NETWORK_ID, name: NETWORK_LABEL } as const;
/** Stellar RPC serves current ledger state only. */
export const readsPastState = false;
/** A market id has no page of its own: it lives in the engine's contract. */
export const explorerAddress = (a: string) => isEngineAddress(a) ? `${EXPLORER_URL}/contract/${manifest.contracts.engine.address}` : `${EXPLORER_URL}/${a.startsWith("C") ? "contract" : "account"}/${a}`;
export const explorerTx = (h: string) => `${EXPLORER_URL}/tx/${h}`;
export const networkLabel: string = NETWORK_LABEL;
/** A market is named by its 32-byte id, because one vault contract holds every market. */
export const isEngineAddress = (a: string) => /^0x[0-9a-f]{64}$/.test(a);
export const isAccountAddress = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
export const chainCopy = { network: networkLabel, xlm: "XLM", testXlm: "test XLM", testnetXlm: "testnet XLM", venue: "AXIS",
  // The app asks Friendbot itself, so there is no faucet page to open.
  xlmFaucetUrl: undefined as string | undefined, xlmFaucetName: "Stellar testnet faucet", builtOn: "Stellar",
  contracts: "contracts", networkDetail: networkLabel, explorerHost: "stellar.expert",
  firstTradeFee: "", networkFeeNote: "Mainnet XLM cannot pay testnet fees.",
  // Friendbot gives 10,000 XLM. This floor only separates a funded account from an unfunded one.
  xlmDecimals: 7, xlmReady: 100_000_000n };

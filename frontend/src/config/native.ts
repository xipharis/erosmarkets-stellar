// The Stellar build's `@/config/native`: each market's YES and NO tokens. One native contract holds the collateral behind
// every pair, and both tokens trade against USDC on the AXIS exchange.
import type { Address, Hex } from "@/lib/hex";
import { axisContract, contracts, deployment, markets } from "./deployment";

export type NativeBinding = {
  slug: string; marketId: Hex; vault: Address; vaultCodehash: Hex; yesToken: Address; noToken: Address;
  yesSymbol: string; noSymbol: string; yesBook: Address; noBook: Address; collateral: Address; scheduledT: number;
  /** A normal prediction market: spot only, no leveraged market. */
  spotOnly?: boolean;
};
type Bound = NativeBinding & { engine: Address };
const addr = (a: string) => a as Address, axis = addr(axisContract), vault = addr(contracts.native.address);
const bindings = new Map<string, Bound>(markets.map((m) => [m.engine, {
  slug: m.stellar.slug, marketId: m.marketId, vault, vaultCodehash: `0x${contracts.native.wasm}` as Hex, yesToken: addr(m.stellar.yes), noToken: addr(m.stellar.no),
  yesSymbol: "YES", noSymbol: "NO", yesBook: axis, noBook: axis, collateral: deployment.risk.collateralToken, scheduledT: m.stellar.tau, engine: m.engine,
}]));
/** Kept for the shared imports; every Stellar market has a leveraged market too. */
export const SPOT_MARKET_FACTORY = "" as Address;
export const nativeBinding = (engine: string) => bindings.get(engine.toLowerCase());
export const isSpotOnly = (_engine: string) => false;
export const nativeBindingForVault = (address: string) => [...bindings.values()].find((b) => b.vault === address);
export const nativeBindingForTarget = (target: string) => [...bindings.values()].find((b) => [b.vault, b.yesToken, b.noToken].includes(target as Address));

// The Stellar build's `@/lib/trader`: names an account's calls. `calls.ts` turns each one into a contract call.
import type { Address } from "@/lib/hex";
import { deployment, marketByEngine } from "@/config/deployment";

const positive = (atoms: bigint) => {
  if (atoms <= 0n || atoms >= 1n << 127n) throw new Error("Enter an amount greater than zero.");
  return atoms;
};
export type PlaceOrder = { kind: number; isBuy: boolean; reduceOnly: boolean; tick: number; size: bigint; maxFills: number; expiryBlock: number | bigint };

export function ownerTrader(engine: string, owner: string) {
  const market = marketByEngine(engine);
  if (!market) throw new Error("This market is not in a verified deployment.");
  const vault = deployment.risk.collateralVault, token = deployment.risk.collateralToken;
  const call = (address: Address, functionName: string, args: readonly unknown[] = []) => ({ address, functionName, args });
  return {
    approve: (atoms: bigint) => call(token, "approve", [vault, positive(atoms)]),
    deposit: (atoms: bigint) => call(vault, "deposit", [positive(atoms)]),
    allocate: (atoms: bigint) => call(vault, "allocate", [market.engine, positive(atoms), false]),
    placeOrder: (order: PlaceOrder) => call(market.engine, "placeOrder", [order]),
    cancel: (id: number) => call(market.engine, "cancel", [id]),
    cancelAll: () => call(market.engine, "cancelAll"),
    release: (atoms: bigint) => call(market.engine, "release", [positive(atoms)]),
    withdraw: (atoms: bigint) => call(vault, "withdraw", [positive(atoms)]),
    claim: () => call(vault, "claim", [market.engine, owner]),
  };
}

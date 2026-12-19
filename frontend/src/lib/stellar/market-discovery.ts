// The Stellar build's `@/lib/market-discovery`: the markets of the reviewed deployment, and nothing else.
import type { Address } from "@/lib/hex";
import { deployment, marketByEngine, markets, oracleMarkets, type MarketManifest } from "@/config/deployment";
import { PublicError } from "../public-error";
import { latestLedger } from "./contracts";
import { ensureDeployment } from "./deployment-check";

export const resolveMarket = async (engine: string): Promise<MarketManifest | undefined> => marketByEngine(engine);

export async function readAssets(engine: Address, _block: bigint) {
  if (!marketByEngine(engine)) throw new PublicError("Market is not in a verified deployment.");
  await ensureDeployment(engine);
  const { collateralVault: vault, collateralToken: token, collateralDecimals: decimals, collateralSymbol: symbol } = deployment.risk;
  return { vault, token, decimals, symbol };
}
export async function discoverMarkets() {
  return { markets, oracleIds: oracleMarkets.map((m) => m.id), indexed: false, block: (await latestLedger()).number };
}

// The Stellar build's `@/config/deployment`: the reviewed testnet deployment, written by `stellar/clients/ops/manifest.ts`.
// One vault contract holds every market, so where the screens pass a market's "engine" they pass its 32-byte id.
import type { Address, Hex } from "@/lib/hex";
import { NETWORK_ID, NETWORK_PASSPHRASE } from "@/lib/stellar/network";
import manifest from "./public-manifest.json";

if (manifest.network !== "testnet" || manifest.passphrase !== NETWORK_PASSPHRASE) throw new Error("Verified Stellar testnet deployment required.");
export const contracts = manifest.contracts;
export const axisContract: string = manifest.axis;
/** Wallets of our own automated traders. Their trades are labelled, and do not count as volume. */
export const botWallets: ReadonlySet<string> = new Set(manifest.bots as string[]);
const addr = (a: string) => a as Address;

export const publicManifest = { ...manifest, networkId: NETWORK_ID };
export const deploymentManifests = [publicManifest];
export const manifestForEngine = (engine: string) => marketByEngine(engine) && publicManifest;

export const deployment = {
  networkId: NETWORK_ID,
  risk: {
    collateralVault: addr(contracts.vault.address), collateralToken: addr(manifest.collateral.address),
    collateralDecimals: manifest.collateral.decimals, collateralSymbol: manifest.collateral.symbol,
  },
  oracle: {
    resolutionOracle: addr(contracts.oracle.address), marketRegistry: addr(contracts.oracle.address),
    venueAdapter: addr(contracts.venue.address), bondToken: addr(manifest.collateral.address), deployBlock: 0n,
  },
} as const;

export type MarketManifest = {
  engine: Address; marketId: Hex; listingHash: Hex; deployBlock: bigint;
  title: string; short: string; oracleMarketId: Hex | null;
  resolution: "MANUAL_TEST_AUTHORITY" | "ORACLE"; fixture: boolean; role: "demo" | "terminal-test";
  archived?: boolean; category?: string; source?: string;
  stellar: { slug: string; yes: string; no: string; tau: number; listedAt: number; voidSecs: number; depthNLots: bigint };
};
export const markets: MarketManifest[] = manifest.markets.map((m) => ({
  engine: `0x${m.id}`, marketId: `0x${m.id}`, listingHash: `0x${m.listingHash}`, deployBlock: 0n, title: m.title, short: m.short,
  category: m.category, source: "Eros native", oracleMarketId: `0x${m.id}`, resolution: "ORACLE", fixture: m.dummy, role: "demo", archived: m.archived,
  stellar: { slug: m.slug, yes: m.yes, no: m.no, tau: m.tau, listedAt: m.listedAt, voidSecs: m.voidSecs, depthNLots: BigInt(m.depthNLots) },
}));
if (new Set(markets.map((m) => m.engine)).size !== markets.length) throw new Error("Duplicate market deployment.");
/** Every Stellar market has YES/NO tokens that trade on AXIS, and its INDEX is the price of its own YES book. */
export const isNativeMarket = (_m: Pick<MarketManifest, "source">) => true;
export const oracleMarkets = markets.map((m) => ({ id: m.marketId, note: m.fixture
  ? "Rehearsal market on Stellar testnet: not a real event. INDEX comes from its own YES book on AXIS; disputes go to Tholos with resolvers run by Eros."
  : "Stellar testnet market. INDEX comes from its own YES book on AXIS; disputes go to Tholos with resolvers run by Eros." }));
export const marketByEngine = (engine: string) => markets.find((m) => m.engine === engine.toLowerCase());

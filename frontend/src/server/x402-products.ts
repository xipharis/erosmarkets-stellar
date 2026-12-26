// The two things on sale and the order of a sale: is it a market, is there something to sell, is it paid, read, settle, send.
import type { MarketManifest } from "@/config/deployment";
import { findMarket, marketStatus, notResolved, oddsEnded, readEvidence, readOdds, type MarketStatus } from "./agent-data";
import { configuredShop, NotSold, refuse, reply, type Shop } from "./x402";

type Product = { description: string; read: (m: MarketManifest) => Promise<unknown>; refusal: (m: MarketManifest, s: MarketStatus) => NotSold | undefined };
export const PRODUCTS: Record<string, Product> = {
  odds: { description: "Current odds of one market: YES bid, ask and midpoint on AXIS, the perpetual's index and mark with their age, and a flag when any of it is stale.",
    read: readOdds, refusal: (m, s) => s.prices === "ended" ? oddsEnded(m) : undefined },
  evidence: { description: "The evidence behind one market's result: outcome, how it was decided, hashes, bond, dispute and the transaction of each step.",
    read: readEvidence, refusal: (m, s) => s.status === "trading" ? notResolved(m) : undefined },
};
const BASE = "/api/agent/markets";
export const productPath = (slug: string, product: string) => `${BASE}/${slug}/${product}`;
export const openConfiguredShop = () => configuredShop(Object.fromEntries(Object.entries(PRODUCTS).map(([name, p]) => [productPath(":market", name), p.description])));

export type Counter = { shop: () => Promise<Shop>; status: (m: MarketManifest) => Promise<MarketStatus>; products: Record<string, Product> };
const live: Counter = { shop: openConfiguredShop, status: marketStatus, products: PRODUCTS };

export async function sellMarketData(request: Request, name: string, productName: string, { shop, status, products }: Counter = live): Promise<Response> {
  const product = Object.hasOwn(products, productName) ? products[productName] : undefined, market = findMarket(name);
  if (!product) return reply({ error: `Unknown data. Choose ${Object.keys(products).join(" or ")}.`, charged: false }, 404);
  if (!market) return reply({ error: `Unknown market. ${BASE} lists them for free.`, charged: false }, 404);
  try {
    const counter = await shop(), known = await status(market);
    if (known.status === "unknown") throw new NotSold(503, "This market cannot be read right now. Try again shortly.");
    const refusal = product.refusal(market, known);
    if (refusal) throw refusal;
    return await counter.sell(request, () => product.read(market));
  } catch (e) {
    if (e instanceof NotSold) return refuse(e);
    console.error(`agent ${productName} ${market.stellar.slug}:`, e);
    return refuse(new NotSold(503, "The data is not available right now. Try again shortly."));
  }
}

import { sellMarketData } from "@/server/x402-products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Paid: `odds` or `evidence` of one market. One route for both, so they share one record of used payments. */
export async function GET(request: Request, { params }: { params: Promise<{ market: string; product: string }> }) {
  const { market, product } = await params;
  return sellMarketData(request, market, product);
}

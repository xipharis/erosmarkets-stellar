import { listMarkets } from "@/server/agent-data";
import { paymentSetup, publicUrl, reply, terms } from "@/server/x402";
import { PRODUCTS, productPath } from "@/server/x402-products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Free: every listed market, what is sold about it, and how to pay. */
export async function GET(request: Request) {
  const setup = paymentSetup(), markets = await listMarkets();
  return reply({
    service: "Eros Markets data for agents", docs: publicUrl(request, "/docs/agents"),
    payments: setup.on ? { enabled: true, ...terms, payTo: setup.payTo } : { enabled: false, reason: setup.reason, ...terms },
    products: Object.fromEntries(Object.entries(PRODUCTS).map(([name, p]) => [name, p.description])),
    markets: markets.map((m) => ({ ...m, urls: Object.fromEntries(Object.keys(PRODUCTS).map((name) => [name, publicUrl(request, productPath(m.slug, name))])) })),
  });
}

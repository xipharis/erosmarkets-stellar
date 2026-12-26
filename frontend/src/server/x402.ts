// Payment for one HTTP request, by the x402 protocol: 402 with the terms, a signed USDC transfer back, then the data.
// @x402/core runs the protocol and the facilitator checks and submits the transfer, so no key that can spend is kept here.
import { createHash } from "node:crypto";
import { AfterSettleAbortError, HTTPFacilitatorClient, x402HTTPResourceServer, x402ResourceServer, type FacilitatorClient } from "@x402/core/server";
import type { HTTPRequestContext, HTTPResponseInstructions } from "@x402/core/http";
import { convertToTokenAmount, DEFAULT_TOKEN_DECIMALS, STELLAR_TESTNET_CAIP2, USDC_TESTNET_ADDRESS, validateStellarDestinationAddress } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { deployment } from "@/config/deployment";

const FACILITATOR_URL = "https://channels.openzeppelin.com/x402/testnet", PRICE = "0.001";
if (deployment.risk.collateralToken !== USDC_TESTNET_ADDRESS) throw new Error("The deployment and x402 name different USDC contracts.");
/** Fixed in code: no setting can point a payment at another network or token. */
export const terms = { protocol: "x402", version: 2, scheme: "exact", network: STELLAR_TESTNET_CAIP2, price: `${PRICE} USDC`,
  asset: { symbol: "USDC", contract: USDC_TESTNET_ADDRESS, amount: convertToTokenAmount(PRICE, DEFAULT_TOKEN_DECIMALS) } } as const;
const PAY_WITHIN_SECONDS = 60, REMEMBER_MS = 10 * 60_000;

/** A reason not to sell that the buyer can act on. The buyer is told and never charged. */
export class NotSold extends Error {
  constructor(readonly status: 404 | 409 | 503, message: string) { super(message); }
}
export const reply = (body: unknown, status = 200, headers?: Record<string, string>) => Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
export const refuse = (e: NotSold) => reply({ error: e.message, charged: false }, e.status);
const pass = ({ status, headers, body }: HTTPResponseInstructions) => reply(body ?? {}, status, headers);

/** The chain already refuses a second transfer with the same signature. This stops two copies sent at once from both being
 * served when the facilitator answers each with the same transaction. */
function servedOnce(server: x402ResourceServer) {
  const seen = new Map<string, number>();
  const keyOf = (payload: Readonly<Record<string, unknown>>) => createHash("sha256").update(String(payload.transaction)).digest("hex");
  const claim = (key: string) => {
    const now = Date.now();
    for (const [k, until] of seen) if (until <= now) seen.delete(k);
    if (seen.has(key)) return false;
    seen.set(key, now + REMEMBER_MS); // the signature itself expires after about PAY_WITHIN_SECONDS
    return true;
  };
  const used = { abort: true as const, reason: "payment_already_used", message: "This payment was already used." };
  server.onBeforeVerify(async ({ paymentPayload }) => { if (seen.has(keyOf(paymentPayload.payload))) return used; });
  server.onBeforeSettle(async ({ paymentPayload }) => { if (!claim(keyOf(paymentPayload.payload))) return used; });
  server.onAfterSettle(async ({ result }) => { if (!claim(result.transaction)) throw new AfterSettleAbortError(used.reason, used.message); });
}

export type Shop = { payTo: string; sell: (request: Request, produce: () => Promise<unknown>) => Promise<Response> };

/** `products` maps a route pattern to what is sold there. */
export async function openShop({ facilitator, payTo, products }: { facilitator: FacilitatorClient; payTo: string; products: Record<string, string> }): Promise<Shop> {
  const resources = new x402ResourceServer(facilitator).register(terms.network, new ExactStellarScheme());
  servedOnce(resources);
  const { contract: asset, amount } = terms.asset;
  const http = new x402HTTPResourceServer(resources, Object.fromEntries(Object.entries(products).map(([pattern, description]) => [`GET ${pattern}`, {
    accepts: { scheme: terms.scheme, network: terms.network, payTo, price: { asset, amount }, maxTimeoutSeconds: PAY_WITHIN_SECONDS },
    description, mimeType: "application/json",
    unpaidResponseBody: () => ({ contentType: "application/json", body: { error: "Payment required", ...terms, payTo, help: "/docs/agents" } }),
    settlementFailedResponseBody: (_request, { errorReason, transaction }) => ({ contentType: "application/json",
      body: { error: "The payment did not settle, so no data was sent.", reason: errorReason, ...(transaction && { transaction }) } }),
  }])));
  await http.initialize();

  return { payTo, async sell(request, produce) {
    const { pathname: path } = new URL(request.url);
    const context: HTTPRequestContext = { path, method: request.method, adapter: {
      getHeader: (name) => request.headers.get(name) ?? undefined, getMethod: () => request.method, getPath: () => path, getUrl: () => publicUrl(request),
      // Always JSON: a browser would otherwise get the library's HTML paywall, which cannot pay on Stellar.
      getAcceptHeader: () => "application/json", getUserAgent: () => request.headers.get("user-agent") ?? "",
    } };
    const paid = await http.processHTTPRequest(context);
    if (paid.type === "payment-error") return pass(paid.response);
    if (paid.type !== "payment-verified") throw new Error(`No price is set for ${path}.`);
    let body: string;
    try { body = JSON.stringify(await produce()); }
    catch (error) {
      await paid.cancellationDispatcher.cancel({ reason: "handler_threw", error });
      throw error;
    }
    const settled = await http.processSettlement(paid.paymentPayload, paid.paymentRequirements, paid.declaredExtensions, { request: context, responseBody: Buffer.from(body) });
    if (!settled.success) return pass(settled.response);
    return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...settled.headers } });
  } };
}

/** The address the caller used. Behind a proxy the server's own URL is an internal one. */
export function publicUrl(request: Request, path?: string): string {
  const url = new URL(path ?? request.url, request.url), host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const protocol = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  if (host && URL.canParse(`http://${host}`)) { url.port = ""; url.host = host; }
  if (protocol === "https" || protocol === "http") url.protocol = protocol;
  return url.href;
}

type Setup = { on: true; key: string; payTo: string } | { on: false; reason: string };
export function paymentSetup(env: Record<string, string | undefined> = process.env): Setup {
  const key = env.X402_FACILITATOR_API_KEY?.trim(), payTo = env.X402_PAY_TO?.trim();
  if (!key || !payTo) return { on: false, reason: "Payments are not set up on this server." };
  if (!validateStellarDestinationAddress(payTo)) return { on: false, reason: "X402_PAY_TO is not a Stellar address." };
  return { on: true, key, payTo };
}

let open: { id: string; shop: Promise<Shop> } | undefined;
/** The shop this server's settings describe, opened on first use. */
export function configuredShop(products: Record<string, string>): Promise<Shop> {
  const setup = paymentSetup();
  if (!setup.on) return Promise.reject(new NotSold(503, setup.reason));
  const id = `${setup.key} ${setup.payTo}`;
  if (open?.id !== id) {
    const auth = { Authorization: `Bearer ${setup.key}` };
    const facilitator = new HTTPFacilitatorClient({ url: FACILITATOR_URL, createAuthHeaders: async () => ({ verify: auth, settle: auth, supported: auth }) });
    const entry = { id, shop: openShop({ facilitator, payTo: setup.payTo, products }).catch(() => {
      if (open === entry) open = undefined; // ask again on the next request
      throw new NotSold(503, "The payment service did not answer. Try again shortly.");
    }) };
    open = entry;
  }
  return open.shop;
}

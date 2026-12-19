// A market's resolution record in the shape the resolution page expects. All of it is the oracle's own state.
import { stringToHex } from "@/lib/hex";
import { deployment, marketByEngine } from "@/config/deployment";
import { PublicError } from "../public-error";
import { contract, ledgerAt, marketId, readAt, readNow } from "./contracts";
import { shape } from "./read-shape";

const text = (b: Uint8Array) => new TextDecoder().decode(b), max = (...xs: bigint[]) => xs.reduce((a, b) => a > b ? a : b);
const ATOMS_PER_LOT = 1000n, BPS = 10_000n;

export async function readOracle(engine: string) {
  const market = marketByEngine(engine);
  if (!market) throw new PublicError("This market is not in the verified deployment.");
  const oracle = contract("oracle"), venue = contract("venue"), id = marketId(engine);
  const [{ ledger, value: m }, r] = await Promise.all([readAt(oracle.market(id)), readNow(oracle.resolution(id))]);
  const terms = m.listing.venue, assertion_id = r.assertion_id ?? undefined;
  const [at, minimum, assertion, claim, disputeCase] = await Promise.all([
    ledgerAt(ledger), readNow(venue.bond_terms({ liveness_secs: terms.liveness_reviewed })),
    ...(assertion_id ? [readNow(venue.status_of({ assertion_id })), readNow(venue.claim_of({ assertion_id })), readNow(venue.tholos_case({ assertion_id }))] as const : [] as const),
  ]);
  // The oracle's rule for a public proposal: the largest of the exchange's minimum, the listing's, and a share of open interest.
  const bond = max(terms.min_bond, minimum[0], (r.oi_halt_lots * ATOMS_PER_LOT * BigInt(terms.bond_bps) + BPS - 1n) / BPS);
  return {
    id: market.marketId, block: ledger, now: at.timestamp, oracle: { marketRegistry: deployment.oracle.marketRegistry, resolutionOracle: deployment.oracle.resolutionOracle, engine: market.engine },
    question: text(m.listing.question), rules: text(m.listing.rules), core: { engine: market.engine, tau: m.listing.tau, voidSecs: BigInt(m.listing.void_secs) },
    resolution: shape(r), evidenceURI: text(r.evidence_uri), claim: claim ? stringToHex(text(claim)) : "0x" as const, bond, liveness: terms.liveness_reviewed,
    assertion, tholos: disputeCase ? { contract: disputeCase[0], id: disputeCase[1] } : undefined,
  };
}
export type OracleSnapshot = Awaited<ReturnType<typeof readOracle>>;

// The resolution steps anyone can take, and what each one is on chain.
import { contracts } from "@/config/deployment";
import type { ORACLE_ACTIONS } from "../oracle-actions";
import { callOptions as o, type StellarCall } from "./calls";
import { contract, marketId, readNow } from "./contracts";
import { fromHex } from "./read-shape";
import type { Signer } from "@eros/stellar-clients/contracts";

export type OracleStep = (typeof ORACLE_ACTIONS)[number][0];
const NOT_READY = 0;
function step(name: OracleStep, engine: string, by?: Signer) {
  const c = contract("oracle", by), id = marketId(engine);
  switch (name) {
    case "haltScheduled": return c.halt_scheduled(id, o);
    case "requestResolution": return c.request_resolution(id, o);
    case "escalateToL2": return c.escalate_to_l2(id, o);
    case "openAfterDeadline": return c.open_after_deadline(id, o);
    case "assertProposal": return c.assert_proposal(id, o);
    case "syncAssertion": return c.sync_assertion(id, o);
    case "finalizeMarket": return c.finalize_market(id, o);
    case "voidMarket": return c.void_market(id, o);
    case "expireEarly": return c.expire_early(id, o);
  }
}
/** A step is on offer only when running it now would change something. The contract answers false (or "not ready") for a no-op. */
export const stepWorks = (name: OracleStep, engine: string) => readNow(step(name, engine) as Promise<Awaited<ReturnType<typeof step>> & { result: unknown }>)
  .then((v) => name === "finalizeMarket" ? v !== NOT_READY : v !== false, () => false);

export const stepCall = (name: OracleStep, engine: string, label: string): StellarCall => ({ address: contracts.oracle.address, functionName: name, label, build: async (by) => ({ contract: await step(name, engine, by) }) });
export const proposeCall = (engine: string, outcome: number, uri: string, evidence: string): StellarCall => ({ address: contracts.oracle.address, functionName: "proposePermissionless", label: "propose outcome",
  build: async (by) => ({ contract: await contract("oracle", by).propose_permissionless({ ...marketId(engine), proposer: by.publicKey, outcome, uri: new TextEncoder().encode(uri), evidence_hash: fromHex(evidence) }, o) }) });
export const disputeCall = (assertionId: string): StellarCall => ({ address: contracts.venue.address, functionName: "dispute", label: "dispute this outcome",
  build: async (by) => ({ contract: await contract("venue", by).dispute({ assertion_id: fromHex(assertionId), disputer: by.publicKey }, o) }) });

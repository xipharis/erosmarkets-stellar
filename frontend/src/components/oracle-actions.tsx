"use client";
// The Stellar build's `@/components/oracle-actions`: the exact claim that was posted, every resolution step the oracle would
// accept now, a bonded public proposal, and a bonded dispute while the challenge window is open.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { hexToString } from "@/lib/hex";
import { fmtDuration } from "@/lib/units";
import { deployment } from "@/config/deployment";
import { canDispute, ORACLE_ACTIONS, validEvidence } from "@/lib/oracle-actions";
import { useTx } from "@/lib/stellar/tx";
import { useOwner } from "@/components/wallet";
import type { OracleSnapshot as Data } from "@/lib/stellar/oracle-reads";
import { contract, readNow, usdcAtoms } from "@/lib/stellar/contracts";
import { disputeCall, proposeCall, stepCall, stepWorks } from "@/lib/stellar/oracle-steps";
import { contracts } from "@/config/deployment";
import { atomsToUsdc } from "@/lib/units";
import { explorerAddress } from "@/config/chain";
import { Button, Row } from "./ui";
import { FieldError, useFieldErrors, PendingState } from "./feedback";
import { TxFeedback } from "./tx-feedback";

// The oracle's own state numbers and its limit on attempts.
const S_OPEN = 6, S_PROPOSED = 7, A_MAX = 3;

export function OracleActions({ data: d }: { data: Data }) {
  const owner = useOwner(), tx = useTx();
  const [outcome, setOutcome] = useState(1), [uri, setUri] = useState(""), [hash, setHash] = useState("");
  const [accepted, setAccepted] = useState(false);
  const uriValid = /^(https:\/\/|ipfs:\/\/)/.test(uri) && new TextEncoder().encode(uri).length <= 256;
  const hashValid = /^0x[0-9a-fA-F]{64}$/.test(hash) && !/^0x0+$/.test(hash);
  const validation = useFieldErrors({ uri: uriValid ? "" : "Use an HTTPS or IPFS evidence URL, up to 256 bytes.", hash: hashValid ? "" : "Enter a nonzero 32-byte content hash (0x followed by 64 hex characters)." });
  const r = d.resolution, engine = d.core.engine;
  const busy = tx.state.status === "pending" || tx.state.status === "sent";

  const info = useQuery({
    queryKey: ["oracle-actions", d.id, owner.address, r.state, r.attempts, r.assertionId], enabled: !!owner.address, refetchInterval: 15000,
    queryFn: async () => {
      const [allowed, balance, minimum] = await Promise.all([Promise.all(ORACLE_ACTIONS.map(([name]) => stepWorks(name, engine))), usdcAtoms(owner.address!), readNow(contract("venue").minimum_bond())]);
      const a = r.state === S_PROPOSED ? d.assertion : undefined;
      return { allowed, balance, minimum, assertion: a && { bond: a.bond, expiresAt: a.expires_at, disputable: canDispute({ exists: true, disputed: !!a.disputer, settled: a.settled, expiresAt: a.expires_at }, d.now) } };
    },
  });
  const current = info.data;
  const propose = r.state === S_OPEN && r.attempts < A_MAX && !!current;
  const dispute = !!current?.assertion?.disputable;
  const ready = !!owner.address && !busy;
  const amount = (v: bigint) => `${atomsToUsdc(v)} ${deployment.risk.collateralSymbol}`;

  async function bonded(kind: "propose" | "dispute") {
    if (!owner.address || !accepted) return;
    if (kind === "propose" && !validation.reveal()) return;
    await tx.run(owner.address, [kind === "propose" ? proposeCall(engine, outcome, uri, hash) : disputeCall(r.assertionId!)]);
    setAccepted(false);
  }

  return <div className="col-span-full border-t border-line pt-4">
    {d.claim !== "0x" && <details className="mb-4"><summary className="label cursor-pointer text-fg-2">Exact assertion claim</summary><p className="mt-2 whitespace-pre-wrap break-words text-xs text-fg-3">{hexToString(d.claim)}</p></details>}
    {!owner.address && <p className="text-sm text-fg-3">Connect a wallet to propose, challenge or advance resolution.</p>}
    {owner.address && !info.isError && !current && <PendingState>Checking available oracle actions…</PendingState>}
    {info.isError && <p role="alert" className="text-sm text-ask">Action checks unavailable. <button className="underline" onClick={() => info.refetch()}>Retry</button></p>}
    {(propose || dispute) && current && <div className="mb-4 grid max-w-xl gap-3 border border-line-strong p-4">
      <h3 className="text-base font-semibold">{propose ? "Propose an outcome" : "Challenge this outcome"}</h3>
      <dl><Row k="Bond at risk" v={amount(propose ? d.bond : current.assertion!.bond)} /><Row k="Challenge window" v={fmtDuration(dispute ? current.assertion!.expiresAt - d.now : d.liveness)} /></dl>
      {propose && <>
        <label className="label">Outcome<select className="mt-1 h-10 w-full border border-line-strong bg-ground px-2" value={outcome} onChange={(e) => setOutcome(Number(e.target.value))}>{["YES", "NO", "INVALID"].map((x, i) => <option key={x} value={i + 1} disabled={!!(r.rejectedMask & (1 << (i + 1)))}>{x}</option>)}</select></label>
        <label className="label">Evidence URL<input className="mt-1 h-10 w-full border border-line-strong bg-ground px-2 normal-case" placeholder="https://… or ipfs://…" value={uri} {...validation.props("uri")} onChange={(e) => setUri(e.target.value)} /><FieldError id={validation.errorId("uri")}>{validation.message("uri")}</FieldError></label>
        <label className="label">Evidence content hash<input className="mt-1 h-10 w-full border border-line-strong bg-ground px-2 normal-case" placeholder="0x… (32 bytes)" value={hash} {...validation.props("hash")} onChange={(e) => setHash(e.target.value)} /><FieldError id={validation.errorId("hash")}>{validation.message("hash")}</FieldError></label>
      </>}
      <label className="flex items-start gap-2 text-xs text-fg-2"><input type="checkbox" className="mt-0.5" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />I understand this bond can be lost if the decision goes against me.</label>
      <Button variant="primary" size="lg" disabled={!ready || !accepted || current.balance < (propose ? d.bond : current.assertion!.bond) || (propose && (!validEvidence(uri, hash) || !!(r.rejectedMask & (1 << outcome))))} onClick={() => bonded(propose ? "propose" : "dispute")}>{current.balance < (propose ? d.bond : current.assertion!.bond) ? "Insufficient bond tokens" : propose ? "Post proposal and bond" : "Dispute and post bond"}</Button>
    </div>}
    <div className="flex flex-wrap gap-2">{ORACLE_ACTIONS.map(([name, label], i) => current?.allowed[i] && <Button key={name} disabled={!ready} onClick={() => owner.address && tx.run(owner.address, [stepCall(name, engine, label.toLowerCase())])}>{label}</Button>)}</div>
    {d.tholos && <p className="mt-3 text-xs text-fg-3">Disputes are decided in <a className="underline" href={explorerAddress(d.tholos.contract)} target="_blank" rel="noreferrer">Tholos case {String(d.tholos.id)}</a>. On testnet the resolvers are run by Eros.</p>}
    <TxFeedback state={tx.state} />
  </div>;
}

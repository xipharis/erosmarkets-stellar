"use client";
// The Stellar build's `@/lib/tx`: runs one or more actions in order and reports each stage to the screen that asked.
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Address, Hash } from "@/lib/hex";
import { chain } from "@/config/chain";
import { useWalletSession } from "@/components/wallet-session";
import { isContractAccount } from "./account";
import { recordFlow, ledgerFlow } from "../money-ledger";
import { lockWalletTransaction } from "../transaction-lock";
import { createWalletGuard } from "../wallet-safety";
import { isApproval, type StellarCall } from "./calls";
import { ensureDeployment } from "./deployment-check";
import { NotSent, revertMessage } from "./errors";
import type { Landed } from "./send";
import type { OrderSummary } from "./order-summary";
import { feePayer } from "./passkey/fee-payer";
import { DISMISSED } from "./passkey/prompts";
import { DECLINED } from "./signing-prompt";
export { revertMessage } from "./errors";
export { summarizeOrder } from "./order-summary";

type TxPhase = "preflight" | "signature" | "confirmation" | "post-confirmation";
type CompletedStep = { hash: Hash; label: string };
type Tone = OrderSummary["tone"];
export type TxState =
  | { status: "idle" }
  | { status: "pending"; step: string }
  | { status: "sent"; hash: Hash; step: string }
  | { status: "done"; hash: Hash; summary: string; tone: Tone }
  | { status: "error"; message: string; hash?: Hash; step?: string; phase?: TxPhase; completed?: CompletedStep[] };
export type Call = StellarCall;

export function useTx() {
  const qc = useQueryClient();
  const { getSnapshot, signTransaction } = useWalletSession();
  const running = useRef(false);
  const [result, setResult] = useState<{ scope: string; state: TxState }>({ scope: "", state: { status: "idle" } });
  const now = getSnapshot(), scope = `${now.address}:${now.connectorUid}:${now.version}`;
  // A result belongs to the wallet that started it; another wallet starts clean.
  const state: TxState = result.scope === scope ? result.state : { status: "idle" };

  async function run(account: Address, calls: Call[], summarize?: (events: readonly unknown[]) => OrderSummary): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    const set = (s: TxState) => setResult({ scope, state: s });
    const completed: { hash: Hash; label: string }[] = [];
    let unlock: (() => void) | undefined, step: string | undefined, hash: Hash | undefined, end: TxState, landed: Landed | undefined;
    let phase: "preflight" | "signature" | "confirmation" = "preflight";
    try {
      const guard = createWalletGuard(getSnapshot, account, chain.id);
      unlock = lockWalletTransaction(chain.id, account);
      const steps = calls.filter((c) => !isApproval(c));
      for (const c of steps) if (c.account && c.account !== account) throw new Error("Transaction belongs to a different wallet or network.");
      set({ status: "pending", step: "Checking the contracts" });
      const [{ sendCall }] = await Promise.all([import("./send"), ensureDeployment()]);
      const payer = isContractAccount(account) ? await feePayer.ready() : account;
      for (const c of steps) {
        step = c.label; hash = undefined;
        landed = await sendCall(c, { owner: account, payer, sign: signTransaction, assertCurrent: guard.assertCurrent, onStep: (s) => {
          phase = s.phase; hash = s.hash as Hash | undefined;
          set(s.hash ? { status: "sent", hash: s.hash as Hash, step: s.step } : { status: "pending", step: s.step });
        } });
        completed.push({ hash: landed.hash as Hash, label: c.label });
        hash = undefined;
        // This browser's record of money moved into and out of markets, for the profit and loss display.
        const flow = ledgerFlow(c);
        if (flow) { recordFlow(window.localStorage, chain.id, flow.engine, account, flow.atoms, Date.now()); window.dispatchEvent(new Event("eros:ledger")); }
        guard.assertCurrent();
      }
      if (!landed) throw new Error("Nothing to send.");
      end = { status: "done", hash: landed.hash as Hash, ...(summarize ? summarize(landed.events) : { summary: `${step} confirmed`, tone: "neutral" }) };
    } catch (e) {
      const sent = e instanceof NotSent ? undefined : hash;
      // Closing the confirmation or the passkey prompt is a decision, not a failure.
      end = [DECLINED, DISMISSED].includes((e as Error).message) && !completed.length ? { status: "idle" } : { status: "error", message: revertMessage(e), ...(sent ? { hash: sent } : {}), ...(step ? { step, phase } : {}), ...(completed.length ? { completed } : {}) };
    } finally {
      unlock?.();
      running.current = false;
    }
    set(end);
    if (completed.length) void qc.invalidateQueries().catch(() => {});
    return end.status === "done";
  }
  return { state, run, reset: () => setResult({ scope, state: { status: "idle" } }) };
}

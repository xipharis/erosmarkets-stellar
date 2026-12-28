"use client";

import { useSyncExternalStore } from "react";
import { NETWORK_LABEL } from "@/lib/stellar/network";
import { signingPrompts } from "@/lib/stellar/signing-prompt";
import { Button } from "./ui";
import { Frame } from "./wallet-passkey";

/** The confirmation window of the wallets that have none of their own: the test wallet and the passkey wallet. */
export function ConfirmDialog() {
  const request = useSyncExternalStore(signingPrompts.subscribe, signingPrompts.current, () => undefined);
  if (!request) return null;
  const { what, answer } = request;
  return <Frame title="CONFIRM.TRANSACTION" onClose={() => answer(false)}>
    <p className="text-lg font-semibold text-fg">{what.action}</p>
    <dl className="mt-3 border-t border-line">
      {what.details.map(([label, value]) => <div key={label} className="flex items-baseline justify-between gap-4 border-b border-line py-2 text-sm">
        <dt className="shrink-0 text-fg-3">{label}</dt><dd className="tnum min-w-0 break-words text-right text-fg">{value}</dd>
      </div>)}
    </dl>
    <p className="mt-3 text-xs leading-relaxed text-fg-3">{what.passkey ? "Your device asks for your face, fingerprint or PIN next. " : ""}Nothing is signed until you confirm. Answer within three minutes. {NETWORK_LABEL} only.</p>
    <div className="mt-4 grid grid-cols-2 gap-2">
      <Button size="lg" variant="secondary" onClick={() => answer(false)}>Cancel</Button>
      <Button size="lg" variant="primary" onClick={() => answer(true)}>Confirm</Button>
    </div>
  </Frame>;
}

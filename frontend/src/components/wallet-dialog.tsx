"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Check, Copy, LogOut, X } from "lucide-react";
import { explorerAddress } from "@/config/chain";
import { NETWORK_LABEL } from "@/lib/stellar/network";
import { Button } from "./ui";
import { WalletTools } from "./wallet-tools";

type Props = {
  dialogRef: RefObject<HTMLDialogElement | null>;
  address?: string;
  wallet?: { id: string; name: string };
  busy: boolean;
  error: string | null;
  onSwitch: () => Promise<void>;
  onDisconnect: () => Promise<void>;
};

export function CopyValue({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    if (timer.current) clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
      timer.current = setTimeout(() => setStatus("idle"), 2000);
    } catch { setStatus("failed"); }
  }
  return <div>
    <div className="flex items-center gap-3">
      <code className="min-w-0 flex-1 select-all break-all text-xs text-fg-3">{value}</code>
      <Button type="button" size="sm" className="shrink-0" aria-label={`Copy ${label}`} onClick={copy}>
        {status === "copied" ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
        {status === "copied" ? "Copied" : "Copy"}
      </Button>
    </div>
    <span role="status" className="sr-only">{status === "copied" ? "Copied." : ""}</span>
    {status === "failed" && <p role="alert" className="mt-2 text-xs text-signal-text">Clipboard access was blocked. Select the text above to copy it.</p>}
  </div>;
}

export function WalletDialog({ dialogRef, address, wallet, busy, error, onSwitch, onDisconnect }: Props) {
  const close = () => dialogRef.current?.close();
  return (
    <dialog ref={dialogRef} aria-labelledby="wallet-dialog-title"
      className="ui-dialog m-auto max-h-[calc(100dvh-2rem)] w-[min(440px,calc(100vw-2rem))] overflow-y-auto border border-line-strong bg-ground p-0 text-fg backdrop:bg-ink/40"
      onClick={(e) => e.target === dialogRef.current && close()}>
      <div className="label flex h-10 items-center justify-between pl-4 text-fg-3 shadow-[inset_0_-1px_0_var(--color-line-strong)]">
        <h2 id="wallet-dialog-title">YOUR.WALLET</h2>
        <button onClick={close} className="flex h-10 w-10 items-center justify-center hover:bg-hover hover:text-fg" aria-label="Close wallet">
          <X size={15} aria-hidden />
        </button>
      </div>
      {address && wallet && <div className="p-4" aria-busy={busy}>
        <p className="text-sm font-medium">{wallet.name} <span className="font-normal text-fg-3">· {NETWORK_LABEL}</span></p>
        <div className="mt-3"><CopyValue value={address} label="address" /></div>
        <a href={explorerAddress(address)} target="_blank" rel="noreferrer" className="mt-3 inline-block text-xs underline">View on explorer ↗</a>
        <WalletTools key={address} address={address} walletId={wallet.id} close={close} reopen={() => dialogRef.current?.showModal()} />
        {error && <p role="alert" className="mt-3 break-words text-xs leading-relaxed text-signal-text">{error}</p>}
        <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
          <Button variant="secondary" disabled={busy} onClick={onSwitch}>Use another wallet</Button>
          <Button variant="ghost" disabled={busy} onClick={onDisconnect}><LogOut size={14} aria-hidden />Disconnect</Button>
        </div>
      </div>}
    </dialog>
  );
}

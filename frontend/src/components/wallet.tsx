"use client";

import { Wallet, ChevronDown } from "lucide-react";
import { Button } from "./ui";
import { useWalletSession } from "./wallet-session";
import { chain } from "@/config/chain";
import { shortAddr } from "@/lib/units";

/** Balances and writes always belong to the connected wallet. It signs for one network only, so it is never on a wrong one. */
export function useOwner() {
  const { address } = useWalletSession();
  return { address, networkId: chain.id, connected: !!address };
}

/** The same connect action offered by the top bar. */
export function useLoginAction() {
  const { ready, open, configured, error } = useWalletSession();
  const label = !configured || (!ready && error) ? "Wallet unavailable" : ready ? "Connect wallet" : "Loading wallet…";
  return { ready, login: open, label };
}

export function WalletButton() {
  const session = useWalletSession();
  const { address } = useOwner();
  const login = useLoginAction();
  const label = session.busy ? "Connecting…" : address ? shortAddr(address) : login.label;

  return (
    <div className="relative">
      <Button variant={address ? "secondary" : "primary"} size="sm" disabled={!session.ready}
        className="min-h-9 whitespace-nowrap sm:min-h-10 sm:px-4 disabled:opacity-100!"
        onClick={session.open} aria-haspopup="dialog" aria-label={address ? `Manage wallet ${address}` : label}>
        <Wallet size={14} aria-hidden />
        {label}
        {address && <ChevronDown size={12} aria-hidden />}
      </Button>
      {session.error && <p role="alert" className="absolute right-0 top-full z-30 mt-2 w-64 border border-line-strong bg-ground p-3 text-xs text-signal-text">{session.error}</p>}
    </div>
  );
}

"use client";

import { createContext, useContext } from "react";
import type { Address } from "@/lib/hex";
import type { WalletSnapshot } from "@/lib/wallet-safety";
export type { WalletSnapshot } from "@/lib/wallet-safety";

export type WalletSession = {
  /** This build can connect a wallet. */
  configured: boolean;
  ready: boolean;
  busy: boolean;
  address?: Address;
  /** The connected wallet's name, for the wallet dialog. */
  walletName?: string;
  error: string | null;
  open: () => void;
  disconnect: () => Promise<void>;
  getSnapshot: () => WalletSnapshot;
  /** Ask the connected wallet to sign a transaction (base64 XDR). Returns the checked, signed XDR. */
  signTransaction: (xdr: string) => Promise<string>;
};

// Public market reads work before, and without, a wallet connection.
export const unavailableWalletSession: WalletSession = {
  configured: false,
  ready: false,
  busy: false,
  error: null,
  open: () => {},
  disconnect: async () => {},
  getSnapshot: () => ({ ready: false, version: 0 }),
  signTransaction: async () => { throw new Error("Connect a wallet before continuing."); },
};
export const WalletSessionContext = createContext<WalletSession>(unavailableWalletSession);

export const useWalletSession = () => useContext(WalletSessionContext);

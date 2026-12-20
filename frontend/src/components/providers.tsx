"use client";

import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WalletSessionContext, unavailableWalletSession } from "./wallet-session";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 3500, refetchOnWindowFocus: false } } }));
  const [WalletProvider, setWalletProvider] = useState<ComponentType<{ children: ReactNode }>>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    try {
      const key = `eros:storage-check:${Date.now()}`;
      window.localStorage.setItem(key, "1");
      window.localStorage.removeItem(key);
    } catch {
      setError("Connecting a wallet needs browser storage. Allow storage for this site and reload. Public markets remain available.");
      return;
    }
    // Loaded after the storage check because the wallet kit reads storage when it is imported.
    void import("./stellar-wallet-provider").then(({ StellarWalletProvider }) => {
      if (!cancelled) setWalletProvider(() => StellarWalletProvider);
    }).catch(() => {
      if (!cancelled) setError("Wallet services could not load. Reload to retry; public markets remain available.");
    });
    return () => { cancelled = true; };
  }, []);

  return <QueryClientProvider client={queryClient}>
    {WalletProvider ? <WalletProvider>{children}</WalletProvider>
      : <WalletSessionContext.Provider value={{ ...unavailableWalletSession, configured: true, error }}>{children}</WalletSessionContext.Provider>}
  </QueryClientProvider>;
}

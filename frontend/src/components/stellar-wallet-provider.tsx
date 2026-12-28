"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { KitEventType, Networks, StellarWalletsKit } from "@creit-tech/stellar-wallets-kit";
import { AlbedoModule } from "@creit-tech/stellar-wallets-kit/modules/albedo";
import { HanaModule } from "@creit-tech/stellar-wallets-kit/modules/hana";
import { LobstrModule } from "@creit-tech/stellar-wallets-kit/modules/lobstr";
import { RabetModule } from "@creit-tech/stellar-wallets-kit/modules/rabet";
import { VarialModule } from "@creit-tech/stellar-wallets-kit/modules/varial";
import { xBullModule } from "@creit-tech/stellar-wallets-kit/modules/xbull";
import { useQueryClient } from "@tanstack/react-query";
import type { Address } from "@/lib/hex";
import { NETWORK_ID, NETWORK_PASSPHRASE } from "@/lib/stellar/network";
import { DISMISSED } from "@/lib/stellar/passkey/prompts";
import { PasskeyModule } from "@/lib/stellar/passkey/wallet";
import { assertSignedTransaction } from "@/lib/stellar/signed-transaction";
import { TestWalletModule } from "@/lib/stellar/test-wallet";
import { WalletSessionContext, type WalletSnapshot } from "./wallet-session";
import { ConfirmDialog } from "./wallet-confirm";
import { WalletDialog } from "./wallet-dialog";
import { PasskeyDialog } from "./wallet-passkey";

let started = false;
function start() {
  if (started) return;
  started = true;
  StellarWalletsKit.init({
    network: Networks.TESTNET,
    // The kit's own default list pulls in an incompatible adapter.
    modules: [new PasskeyModule(), new TestWalletModule(), new VarialModule(), new xBullModule(), new AlbedoModule(), new LobstrModule(), new HanaModule(), new RabetModule()],
    authModal: { showInstallLabel: true, hideUnsupportedWallets: false },
    theme: {
      background: "var(--color-ground)", "background-secondary": "var(--color-panel)", "foreground-strong": "var(--color-fg)",
      foreground: "var(--color-fg)", "foreground-secondary": "var(--color-fg-2)", primary: "var(--color-signal)", "primary-foreground": "var(--color-on-signal)",
      transparent: "rgba(0, 0, 0, 0)", lighter: "var(--color-ground)", light: "var(--color-hover)", "light-gray": "var(--color-line-strong)", gray: "var(--color-fg-3)",
      danger: "var(--color-ask)", border: "var(--color-line-strong)", shadow: "none", "border-radius": "var(--radius-md)", "font-family": "inherit",
    },
  });
}

/** Wallets reject with plain objects as well as errors. */
function reason(e: unknown) {
  const text = (e as { message?: unknown } | undefined)?.message;
  return typeof text === "string" && text ? text : "The wallet did not answer. Unlock it and try again.";
}
const CLOSED = "The user closed the modal.";
const ACCOUNT_QUERIES = ["trader", "trading-snapshot", "previewOrder", "native-balance", "test-usdc-balance"];

export function StellarWalletProvider({ children }: { children: ReactNode }) {
  start();
  const dialog = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const [address, setAddress] = useState<string>();
  const [wallet, setWallet] = useState<{ id: string; name: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Read outside React's render cycle: a pending multi-step flow must see an account change immediately.
  const live = useRef<{ address?: string; walletId?: string; version: number }>({ version: 0 });

  const sync = useCallback((next: string | undefined) => {
    let module: { productId: string; productName: string } | undefined;
    try { module = StellarWalletsKit.selectedModule; } catch { /* Nothing selected yet. */ }
    // A remembered address without its wallet cannot sign, so treat it as disconnected.
    const account = module ? next : undefined;
    if (account !== live.current.address || module?.productId !== live.current.walletId) live.current.version++;
    live.current = { ...live.current, address: account, walletId: module?.productId };
    setAddress(account);
    setWallet(module && account ? { id: module.productId, name: module.productName } : undefined);
  }, []);
  useEffect(() => StellarWalletsKit.on(KitEventType.STATE_UPDATED, ({ payload }) => sync(payload.address)), [sync]);

  const getSnapshot = useCallback((): WalletSnapshot => ({ address: live.current.address as Address | undefined,
    networkId: NETWORK_ID, connectorUid: live.current.walletId, ready: !!live.current.address, version: live.current.version }), []);

  async function connect() {
    if (busy) return;
    dialog.current?.close();
    setBusy(true); setError(null);
    const previous = live.current.walletId;
    // The event above fires only when the address changes; two wallets can hold the same account.
    try { sync((await StellarWalletsKit.authModal()).address); }
    catch (e) {
      // The kit selects a wallet before it answers, so put the working one back.
      if (previous) StellarWalletsKit.setWallet(previous);
      if (![CLOSED, DISMISSED].includes(reason(e))) setError(reason(e));
    }
    finally { setBusy(false); }
  }

  async function disconnect() {
    live.current = { version: live.current.version + 1 };
    dialog.current?.close();
    await StellarWalletsKit.disconnect();
    setAddress(undefined); setWallet(undefined); setError(null);
    qc.removeQueries({ predicate: (q) => ACCOUNT_QUERIES.includes(String(q.queryKey[0])) });
  }

  const signTransaction = useCallback(async (xdr: string) => {
    const { address: account, version } = live.current;
    if (!account) throw new Error("Connect a wallet before continuing.");
    let signed: string;
    try { signed = (await StellarWalletsKit.signTransaction(xdr, { networkPassphrase: NETWORK_PASSPHRASE, address: account })).signedTxXdr; }
    catch (e) { throw new Error(reason(e)); }
    if (live.current.version !== version) throw new Error("The wallet changed while signing. Nothing was sent.");
    return assertSignedTransaction(xdr, signed, account);
  }, []);

  return <WalletSessionContext.Provider value={{ configured: true, ready: !busy, busy, address: address as Address | undefined, walletName: wallet?.name,
    error, open: () => { setError(null); if (address) dialog.current?.showModal(); else void connect(); }, disconnect, getSnapshot, signTransaction }}>
    {children}
    <WalletDialog dialogRef={dialog} address={address} wallet={wallet} busy={busy} error={error} onSwitch={connect} onDisconnect={disconnect} />
    <PasskeyDialog />
    <ConfirmDialog />
  </WalletSessionContext.Provider>;
}

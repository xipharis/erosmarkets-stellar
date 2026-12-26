"use client";

import { useState } from "react";
import type { Address } from "@/lib/hex";
import { useQuery } from "@tanstack/react-query";
import { formatXlm, isContractAccount, requestTestXlm, xlmBalance } from "@/lib/stellar/account";
import { TEST_WALLET_ID, testWalletSecret } from "@/lib/stellar/test-wallet";
import { TestUsdcFaucet } from "./test-usdc-faucet";
import { Button } from "./ui";
import { CopyValue } from "./wallet-dialog";

export function WalletTools({ address, walletId, close, reopen }: { address: string; walletId: string; close: () => void; reopen: () => void }) {
  const [busy, setBusy] = useState(false), [note, setNote] = useState(""), [secret, setSecret] = useState<string>();
  const passkey = isContractAccount(address);
  // null marks an account that does not exist yet: a query may not resolve to undefined.
  const balance = useQuery({ queryKey: ["native-balance", address], enabled: !passkey, queryFn: async () => (await xlmBalance(address)) ?? null, refetchInterval: 15000 });
  async function fund() {
    setBusy(true); setNote("");
    try { await requestTestXlm(address); setNote("Test XLM received."); }
    catch (e) { setNote((e as Error).message); }
    finally { setBusy(false); void balance.refetch(); }
  }
  return <section className="mt-4 border-t border-line pt-4" aria-label="Wallet tools">
    {passkey ? <p className="text-xs text-fg-3">You pay no fees here. A throwaway testnet account in this browser sends your transactions and pays for them. It cannot sign for you or move your money.</p> : <>
    <div className="flex items-center justify-between gap-3">
      <span className="tnum text-xs">Fees: {balance.isPending ? "Reading…" : balance.isError ? "unavailable" : balance.data === null ? "account not created yet" : formatXlm(balance.data)}</span>
      <button className="text-xs text-signal-text underline" disabled={busy} onClick={fund}>Get test XLM</button>
    </div>
    <p className="mt-2 text-xs text-fg-3">Transaction fees are paid in XLM. Test XLM has no value.</p>
    </>}
    {note && <p role="status" className="mt-2 text-xs text-fg-2">{note}</p>}
    <TestUsdcFaucet address={address as Address} xlmAtoms={balance.data === null ? 0n : balance.data} close={close} reopen={reopen} />
    {walletId === TEST_WALLET_ID && <div className="mt-4 border-t border-line pt-4">
      <p className="text-xs text-fg-3">This test wallet&apos;s key is stored unencrypted in this browser. Never send anything of value to it.</p>
      {secret ? <div className="mt-3"><CopyValue value={secret} label="secret key" /></div>
        : <Button className="mt-3" size="sm" onClick={() => setSecret(testWalletSecret())}>Show secret key</Button>}
    </div>}
  </section>;
}

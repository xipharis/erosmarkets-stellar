"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { X } from "lucide-react";
import { passkeyPrompts, wasDismissed, type Choice, type Request } from "@/lib/stellar/passkey/prompts";
import { shortAddr } from "@/lib/units";
import { Button } from "./ui";

export function Frame({ title, locked = false, onClose, children }: { title: string; locked?: boolean; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); if (!locked) onClose(); }}
    className="ui-dialog m-auto max-h-[calc(100dvh-2rem)] w-[min(440px,calc(100vw-2rem))] overflow-y-auto border border-line-strong bg-ground p-0 text-fg backdrop:bg-ink/40">
    <div className="label flex h-10 items-center justify-between pl-4 text-fg-3 shadow-[inset_0_-1px_0_var(--color-line-strong)]">
      <h2 id={titleId}>{title}</h2>
      <button onClick={onClose} disabled={locked} className="flex h-10 w-10 items-center justify-center hover:bg-hover hover:text-fg disabled:opacity-40" aria-label="Close">
        <X size={15} aria-hidden />
      </button>
    </div>
    <div className="p-4" aria-busy={locked}>{children}</div>
  </dialog>;
}

function Connect({ saved, act, done }: Extract<Request, { kind: "connect" }>) {
  const [step, setStep] = useState<string>(), [note, setNote] = useState<{ text: string; failed: boolean }>();
  const busy = step !== undefined;
  async function choose(choice: Choice) {
    setNote(undefined); setStep(choice.kind === "open" ? "Checking your account" : "Follow your device's prompt");
    try { done(await act(choice, setStep)); }
    catch (e) {
      setNote(wasDismissed(e) ? { text: "The passkey prompt was closed. Nothing was changed.", failed: false }
        : (e as Error).name === "SecurityError" ? { text: "Passkeys do not work at this address. Open the app on localhost or its own domain.", failed: true } : { text: (e as Error).message, failed: true });
      setStep(undefined);
    }
  }
  return <Frame title="PASSKEY.ACCOUNT" locked={busy} onClose={() => done()}>
    <p className="text-sm leading-relaxed text-fg-2">Sign in with your face, fingerprint or device PIN. There is no wallet to install and no seed phrase.</p>
    <div className="mt-4 flex flex-col gap-2">
      {saved.map((address, i) => <Button key={address} size="lg" variant={i ? "secondary" : "primary"} disabled={busy} onClick={() => choose({ kind: "open", address })}>Continue as {shortAddr(address)}</Button>)}
      <Button size="lg" variant={saved.length ? "secondary" : "primary"} disabled={busy} onClick={() => choose({ kind: "create" })}>Create a new account</Button>
      <Button size="lg" variant="secondary" disabled={busy} onClick={() => choose({ kind: "find" })}>Use a passkey I already have</Button>
    </div>
    <p role="status" className="mt-3 text-xs text-fg-2 empty:hidden">{step ? `${step}…` : note && !note.failed ? note.text : ""}</p>
    {note?.failed && <p role="alert" className="mt-3 break-words text-xs leading-relaxed text-signal-text">{note.text}</p>}
    <p className="mt-4 border-t border-line pt-4 text-xs leading-relaxed text-fg-3">Your passkey is the only key to this account, so losing it loses the account. This is for Stellar testnet only: the passkey account software has not had a full public audit.</p>
  </Frame>;
}

function Retry({ done }: Extract<Request, { kind: "retry" }>) {
  return <Frame title="CONFIRM.WITH.PASSKEY" onClose={() => done(false)}>
    <p className="text-sm leading-relaxed text-fg-2">The passkey prompt was closed or did not open. Nothing was signed.</p>
    <div className="mt-4 grid grid-cols-2 gap-2">
      <Button size="lg" variant="secondary" onClick={() => done(false)}>Cancel</Button>
      <Button size="lg" variant="primary" onClick={() => done(true)}>Try again</Button>
    </div>
  </Frame>;
}

/** Shows whatever the passkey wallet is asking for. */
export function PasskeyDialog() {
  const request = useSyncExternalStore(passkeyPrompts.subscribe, passkeyPrompts.current, () => undefined);
  if (!request) return null;
  return request.kind === "connect" ? <Connect {...request} /> : <Retry {...request} />;
}

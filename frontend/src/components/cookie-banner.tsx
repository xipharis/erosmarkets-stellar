"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Button } from "./ui";
import { COOKIE_NOTICE_EVENT } from "./site-footer";

const KEY = "eros-cookie-notice-v1";
const MAX_AGE = 180 * 24 * 60 * 60 * 1000;

/** Informational notice, not consent for tracking. No optional trackers are configured. */
export function CookieBanner() {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const acknowledged = () => {
      try { const at = Number(localStorage.getItem(KEY)); return at > 0 && at <= Date.now() && Date.now() - at < MAX_AGE; } catch { return false; }
    };
    setOpen(!acknowledged());
    const show = () => { restore.current = document.activeElement as HTMLElement; setOpen(true); panel.current?.focus(); };
    const sync = (event: StorageEvent) => { if (event.key === KEY || event.key === null) setOpen(!acknowledged()); };
    window.addEventListener(COOKIE_NOTICE_EVENT, show);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(COOKIE_NOTICE_EVENT, show); window.removeEventListener("storage", sync); };
  }, []);
  useEffect(() => { if (open && restore.current) panel.current?.focus(); }, [open]);
  function dismiss() {
    try { localStorage.setItem(KEY, String(Date.now())); } catch { /* Dismiss for this page session when storage is blocked. */ }
    setOpen(false);
    if (restore.current?.isConnected) restore.current.focus();
  }
  if (!open) return null;
  return <aside ref={panel} tabIndex={-1} aria-labelledby="cookie-title" className="ui-enter sticky bottom-0 z-40 flex max-h-[70dvh] items-center justify-center gap-3 overflow-y-auto border-t border-line-strong bg-panel px-4 py-2 sm:gap-4 sm:px-5" onKeyDown={(e) => { if (e.key === "Escape") dismiss(); }}>
    <ShieldCheck size={20} className="hidden shrink-0 text-signal-text sm:block" aria-hidden />
    <h2 id="cookie-title" className="sr-only">Cookies &amp; storage</h2>
    <p className="text-xs leading-relaxed text-fg-2">
      We use browser storage for your wallet connection and recent order IDs. No ads or optional analytics.{" "}
      <Link href="/privacy#browser-storage" className="text-fg underline decoration-fg-4 underline-offset-4 hover:decoration-signal">How storage is used</Link>
    </p>
    <Button variant="primary" className="min-h-11 shrink-0 sm:px-5" onClick={dismiss}>Got it</Button>
  </aside>;
}

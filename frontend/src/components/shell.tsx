"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, FlaskConical, Radio } from "lucide-react";
import { useHead } from "@/lib/stellar/reads";
import { WalletButton } from "@/components/wallet";
import { networkLabel } from "@/config/chain";
import { cx, readUnavailable } from "./ui";
import { BrandImage } from "./brand-image";
import { PrimaryNav } from "./primary-nav";

function HeadIndicator() {
  const head = useHead();
  const stale = head.data ? Date.now() - head.data.at > 10_000 : false;
  const down = readUnavailable(head) && !head.data;
  return (
    <div className="hidden items-center gap-2 whitespace-nowrap text-xs text-fg-3 lg:flex" title={`Connection to ${networkLabel}`}>
      <Radio size={16} className={down || stale ? "text-fg-3" : "text-signal"} aria-hidden />
      <span>{down ? "RPC unreachable" : stale ? "RPC lagging" : networkLabel}</span>
    </div>
  );
}

export function TopBar() {
  const path = usePathname();
  const terminal = path.startsWith("/m/");
  return (
    <header className={cx("sticky top-0 z-30 h-(--header-height) bg-ground px-2 pt-2 lg:px-3",
      terminal ? "lg:h-[3.625rem]" : "lg:pt-3")}>
      <div className="frame frame-open grid h-full grid-cols-[minmax(0,1fr)_auto] grid-rows-[1fr_2.75rem] items-center gap-x-3 px-3 md:px-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] lg:grid-rows-1 xl:px-6">
        <Link href="/" className="flex h-full w-full min-w-0 max-w-33 items-center justify-self-start sm:max-w-37" aria-label="Eros Markets home">
          <BrandImage className="w-full" />
        </Link>
        <PrimaryNav />
        <div className="relative col-start-2 row-start-1 flex items-center justify-self-end gap-4 lg:col-start-3">
          <HeadIndicator />
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

/** Testnet stand-ins are disclosed, never dressed up as production (frontend.md R11). */
export function TestnetStrip() {
  const terminal = usePathname().startsWith("/m/");
  if (!terminal) return null;
  return <div className="flex min-h-7 flex-wrap items-center gap-x-3 px-4 py-1 text-2xs text-fg-3 md:px-6">
    <span className="font-medium text-signal-text">Testnet</span><span>Test collateral · no monetary value</span>
  </div>;
}

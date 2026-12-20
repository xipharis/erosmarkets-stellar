"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { SelectionLine } from "./selection-line";
import styles from "./primary-nav.module.css";

const links = [
  { href: "/start", label: "Start" },
  { href: "/markets", label: "Markets", match: "/m/" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/resolution", label: "Resolution" },
  { href: "/docs", label: "Docs", match: "/docs/" },
];

export function PrimaryNav() {
  const path = usePathname();
  const current = links.find(({ href, match }) => path === href || (match && path.startsWith(match)));
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const preview = hover ?? focus;
  const target = preview ?? current?.href;

  return (
    <nav aria-label="Primary" className={styles.nav} data-preview={preview || undefined}
      onPointerLeave={() => setHover(undefined)} onPointerCancel={() => setHover(undefined)}>
      {links.map(({ href, label }) => (
        <Link key={href} href={href} data-target={target === href || undefined}
          aria-current={current?.href === href ? (path === href ? "page" : "location") : undefined}
          onPointerEnter={(event) => { if (event.pointerType !== "touch") setHover(href); }}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) {
              setHover(undefined);
              setFocus(href);
            }
          }}
          onBlur={() => setFocus(undefined)}>
          <span data-line-label>{label}</span>
        </Link>
      ))}
      <SelectionLine index={links.findIndex(link => link.href === target)} className="-bottom-px text-signal" />
    </nav>
  );
}

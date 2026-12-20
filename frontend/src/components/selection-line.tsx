"use client";

import { useLayoutEffect, useRef } from "react";

/** One underline for a row of data-line-label elements. A negative index hides it. */
export function SelectionLine({ index, className }: { index: number; className: string }) {
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const line = marker.current!;
    const row = line.parentElement!;
    const labels = row.querySelectorAll<HTMLElement>("[data-line-label]");
    const label = labels[index];
    if (!label) {
      line.removeAttribute("data-visible");
      return;
    }

    // Keep the line in the row's scroll coordinates, even when the tabs overflow.
    let left: number, width: number;
    function align(animate: boolean) {
      const box = label.getBoundingClientRect();
      const x = Math.round(box.left - row.getBoundingClientRect().left - row.clientLeft + row.scrollLeft);
      const w = Math.round(box.width);
      if (left === x && width === w) return;
      left = x;
      width = w;
      line.style.transitionProperty = animate ? "" : "none";
      line.style.transform = `translateX(${left}px) scaleX(${width / 100})`;
    }

    align(line.hasAttribute("data-visible"));
    line.setAttribute("data-visible", "");
    const resize = new ResizeObserver(() => align(false));
    resize.observe(row);
    // A count changing on a preceding tab can shift the active label.
    labels.forEach(item => resize.observe(item));
    return () => resize.disconnect();
  }, [index]);

  return <span ref={marker} className={`ui-selection-line ${className}`} aria-hidden />;
}

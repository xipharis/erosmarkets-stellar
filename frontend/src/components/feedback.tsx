"use client";

import { useEffect, useId, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "./ui";

export function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return <span id={id} role="alert" className="flex items-start gap-2 text-xs leading-relaxed normal-case tracking-normal text-ask"><AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />{children}</span>;
}

/** Errors are revealed on blur (or submit), then update as the user corrects a field. */
export function useFieldErrors(errors: Record<string, string>) {
  const id = useId();
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const message = (name: string) => touched[name] ? errors[name] : "";
  const errorId = (name: string) => `${id}-${name}-error`;
  return {
    message, errorId,
    touch: (name: string) => setTouched((old) => ({ ...old, [name]: true })),
    reset: () => setTouched({}),
    reveal: () => {
      setTouched(Object.fromEntries(Object.keys(errors).map((name) => [name, true])));
      const first = Object.keys(errors).find((name) => errors[name]);
      if (first) document.getElementById(`${id}-${first}`)?.focus();
      return !first;
    },
    props: (name: string) => ({ id: `${id}-${name}`, "aria-invalid": !!message(name), "aria-describedby": message(name) ? errorId(name) : undefined, onBlur: () => setTouched((old) => ({ ...old, [name]: true })) }),
  };
}

export function PendingState({ children }: { children: React.ReactNode }) {
  return <p role="status" className="text-sm text-fg-3">{children}</p>;
}

export function LoadingPanel({ label = "Loading market data" }: { label?: string }) {
  return <p role="status" className="py-3 text-xs text-fg-3">{label}…</p>;
}

/** Never cover an open page during retries, polling or wallet changes. */
export function useInitialLoading(waiting: boolean) {
  const [initial, setInitial] = useState(waiting);
  useEffect(() => {
    if (!waiting) setInitial(false);
  }, [waiting]);
  return initial && waiting;
}

export function ChartPlaceholder({ warming, readError, emptyTitle, emptyReason }: {
  warming?: boolean;
  readError?: boolean;
  emptyTitle: string;
  emptyReason: string;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
      <div className="max-w-xs bg-ground/90 px-4 py-3 text-center">
        {warming ? <p className="text-xs text-fg-3">{readError ? "Price feed unavailable" : emptyTitle}</p> : <>
          <p className="text-sm font-medium">{emptyTitle}</p>
          <p className="mt-1 text-xs text-fg-3">{emptyReason}</p>
        </>}
      </div>
    </div>
  );
}

export function ReadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border border-ask/40 bg-panel p-4"><p className="flex items-start gap-2 text-sm text-ask"><AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />{message}</p><Button className="min-h-11" onClick={retry}>Try again</Button></div>;
}

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Move, Pause, Play, RotateCcw } from "lucide-react";
import { cities } from "./globe-geometry";
import { mountGlobe } from "./globe-motion";
import styles from "./event-globe.module.css";

export function EventGlobe({ close }: { close?: number }) {
  const ocean = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const controls = useRef<ReturnType<typeof mountGlobe>>(undefined);
  const [state, setState] = useState({ index: -1, paused: true, ready: false });

  useEffect(() => {
    controls.current = mountGlobe(canvas.current!, (index, paused) => {
      setState({ index, paused, ready: true });
    });
    return () => controls.current?.destroy();
  }, []);

  const city = cities[state.index];
  const localClose = city && close && Number.isFinite(close) ? new Intl.DateTimeFormat("en-US", {
    timeZone: city.zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(close * 1000) : null;
  const playLabel = state.paused ? "Play globe animation" : "Pause globe animation";

  return (
    <div className={styles.globe}>
      <div className={styles.scene}>
        <svg viewBox="-348 -284 696 568" fill="none" aria-hidden>
          <defs>
            <radialGradient id={ocean}>
              <stop offset="0" stopColor="#030303" />
              <stop offset=".87" stopColor="#040404" />
              <stop offset=".98" stopColor="#101010" />
              <stop offset="1" stopColor="#232323" />
            </radialGradient>
          </defs>
          <g stroke="var(--color-line-strong)">
            <path d="M-335 0H335 M0 -280V280" strokeDasharray="1 6" />
            <path d="M-318 -201h14m-7 -7v14m615 -7h14m-7 -7v14M-318 201h14m-7 -7v14m615 -7h14m-7 -7v14" />
            <circle r="257" strokeDasharray="1 7.41" strokeWidth="5" />
            <circle r="257" strokeDasharray="1 66.28" strokeWidth="12" />
            <ellipse rx="347" ry="88" transform="rotate(-24)" />
            <ellipse rx="314" ry="100" transform="rotate(30)" strokeDasharray="3 5" />
            <circle r="237" fill={`url(#${ocean})`} />
          </g>
          {!state.ready && <image href="/brand/globe.webp" x="-240" y="-240" width="480" height="480" />}
        </svg>
        <canvas ref={canvas} width="696" height="568" tabIndex={state.ready ? 0 : -1}
          role="group" aria-label="Interactive globe. Drag to rotate or select a city. Use arrow keys to visit cities, Space to pause and Home to reset."
          aria-keyshortcuts="ArrowRight ArrowLeft ArrowUp ArrowDown Space Home" />
        <svg viewBox="-348 -284 696 568" fill="none" stroke="var(--color-signal)" aria-hidden>
          <path d="M-314 0 A314 100 0 0 0 314 0" transform="rotate(30)" strokeDasharray="2 4" />
          <path d="M-347 0 A347 88 0 0 0 347 0" transform="rotate(-24)" strokeWidth="1.6" />
          <circle cx="-284" cy="50.5" transform="rotate(-24)" r="4" fill="var(--color-signal)" />
        </svg>
      </div>
      <div className={`ui-controls ${styles.controls}`} style={{ visibility: state.ready ? "visible" : "hidden" }}>
        <output aria-atomic="true">
          {city ? (
            <><b>{city.name}</b>{localClose && <span>Featured close · {localClose}</span>}</>
          ) : (
            <span className="inline-flex items-center gap-2"><Move size={14} aria-hidden />Drag or select a city</span>
          )}
        </output>
        <button type="button" aria-label={playLabel} title={playLabel} onClick={() => controls.current?.toggle()}>
          {state.paused ? <Play size={15} aria-hidden /> : <Pause size={15} aria-hidden />}
        </button>
        <button type="button" className="ui-reset" aria-label="Reset globe" title="Reset globe" onClick={() => controls.current?.reset()}>
          <RotateCcw size={15} aria-hidden />
        </button>
      </div>
    </div>
  );
}

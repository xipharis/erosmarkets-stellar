"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ExposureControls } from "./exposure-controls";
import { DEFAULT_LEVERAGE, type Leverage, MAX_TICK, midTick, MIN_TICK, quotes } from "./depth-model";
import { mountDepth } from "./depth-motion";
import styles from "./market-depth.module.css";

const start = midTick(0) / 10;

export function MarketDepth() {
  const help = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const odds = useRef<HTMLElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const controls = useRef<ReturnType<typeof mountDepth>>(undefined);
  const [paused, setPaused] = useState<boolean>();
  const [leverage, setLeverage] = useState<Leverage>(DEFAULT_LEVERAGE);

  useEffect(() => {
    const slider = canvas.current!;
    let lastTick = -1;
    // Keep the odds attached to the guide without a React render on every frame.
    controls.current = mountDepth(slider, (tick, x) => {
      readout.current!.style.setProperty("--price", (x * 100).toFixed(2) + "%");
      if (lastTick === tick) return;
      lastTick = tick;
      const { bid, ask } = quotes(tick);
      const value = (tick / 10).toFixed(1) + "%";
      odds.current!.textContent = value;
      slider.setAttribute("aria-valuenow", String(tick / 10));
      slider.setAttribute("aria-valuetext", `${value} YES, bid ${(bid / 1000).toFixed(3)}, ask ${(ask / 1000).toFixed(3)}`);
    }, setPaused, () => setLeverage(DEFAULT_LEVERAGE));
    return () => controls.current?.destroy();
  }, []);

  return (
    <figure className={styles.depth}>
      <div className={styles.readout} ref={readout} aria-hidden>
        <span>Yes</span>
        <strong ref={odds} className="display tnum">{start.toFixed(1)}%</strong>
      </div>
      <canvas ref={canvas} width="700" height="520" tabIndex={paused === undefined ? -1 : 0}
        role="slider" aria-label="Simulated YES probability" aria-describedby={help}
        aria-valuemin={MIN_TICK / 10} aria-valuemax={MAX_TICK / 10} aria-valuenow={start}
        aria-keyshortcuts="ArrowRight ArrowLeft ArrowUp ArrowDown Space Home End Escape" />
      <span className="sr-only" id={help}>
        Higher peaks mean larger orders. Bids are white and asks are orange, newest at the front.
        Drag or use the arrow keys to change odds, Space to pause or play, and Escape to reset.
      </span>
      <ExposureControls subject="order book" leverage={leverage} paused={paused} onLeverage={setLeverage}
        onReset={() => controls.current?.reset()} onToggle={() => controls.current?.toggle()} />
    </figure>
  );
}

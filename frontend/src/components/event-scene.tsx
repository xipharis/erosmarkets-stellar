"use client";

import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { DEFAULT_LEVERAGE, type Leverage } from "./depth-model";
import { mountTrade } from "./event-motion";
import { ExposureControls } from "./exposure-controls";
import { HIGH, LOW, MARGIN, quoteAt, type Side, TRADE_QUESTION, tradeAt } from "./trade-demo";
import { Printing, TicketFace } from "./trade-ticket";
import styles from "./event-scene.module.css";

// Each additional multiple fans out one more slip from behind the same trade.
function placement(index: number, level: Leverage) {
  const spread = [0, 0, 1.06, .82, .68, .56][level];
  const layer = index < level ? index * spread : 0;
  const offset = layer - (level - 1) * spread / 2;
  return {
    "--dx": `${offset * 28 / 7.2}cqw`,
    "--dy": `${offset * -47 / 7.2}cqw`,
    "--angle": `${-10 + layer * 11}deg`,
    "--fan": layer,
    "--scale": level === 1 ? 1.07 : 1,
    opacity: index < level ? 1 : 0,
  } as CSSProperties;
}

export function EventScene() {
  const id = useId();
  const stage = useRef<HTMLDivElement>(null);
  const controls = useRef<ReturnType<typeof mountTrade>>(undefined);
  const [paused, setPaused] = useState<boolean>();
  const [level, setLevel] = useState<Leverage>(1);
  const [side, setSide] = useState<Side>("long");
  const [tick, setTick] = useState(quoteAt(0));
  const { position, whole, fraction } = tradeAt(tick, level, side);

  useEffect(() => {
    const animation = mountTrade(stage.current!, {
      onTick: setTick,
      onCompare: () => setLevel(DEFAULT_LEVERAGE),
      onPause: setPaused,
      onReset() {
        setLevel(DEFAULT_LEVERAGE);
        setSide("long");
      },
    });
    controls.current = animation;
    return () => animation.destroy();
  }, []);

  return (
    <figure className={styles.figure}>
      <div data-trade-stage className={styles.stage} ref={stage} role="slider" tabIndex={paused === undefined ? -1 : 0}
        aria-label="Simulated YES probability" aria-describedby={id + "-help"}
        aria-valuemin={LOW / 10} aria-valuemax={HIGH / 10} aria-valuenow={tick / 10}
        aria-valuetext={`${(tick / 10).toFixed(1)}% YES, $${MARGIN} margin, $${position} ${side}, price P&L ${whole}${fraction}`}
        aria-keyshortcuts="ArrowRight ArrowLeft ArrowUp ArrowDown Space Home End Escape">
        <Printing id={id} />
        <div className={styles.deck} data-deck aria-hidden>
          {[4, 3, 2, 1].map(index => (
            <svg key={index} className={styles.sheet} style={placement(index, level)} viewBox="0 0 560 264"
              color={index % 2 ? "#b6b0a9" : "#ff6842"}>
              <use href={`#${id}-back`} />
            </svg>
          ))}
          <div className={styles.sheet} style={placement(0, level)}>
            <div className={styles.flip} data-side={side}>
              <TicketFace id={id} side="long" level={level} tick={tick} />
              <TicketFace id={id} side="short" level={level} tick={tick} />
            </div>
          </div>
        </div>
      </div>
      <span id={id + "-help"} className="sr-only">
        {TRADE_QUESTION} Entry at 50% YES. Drag or use the arrow keys to change the odds.
        Space pauses or resumes. Escape resets the demo. Price P&amp;L excludes fees, funding and liquidation.
      </span>
      <ExposureControls subject="trade" paused={paused} leverage={level}
        direction={{ side, onChange: setSide }} onCompare={() => controls.current?.holdQuote()}
        onLeverage={setLevel}
        onReset={() => controls.current?.reset()} onToggle={() => controls.current?.toggle()} />
    </figure>
  );
}

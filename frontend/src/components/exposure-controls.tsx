import { type CSSProperties, useId } from "react";
import { ArrowRight, Pause, Play, RotateCcw } from "lucide-react";
import { type Leverage, LEVERAGE_STEPS } from "./depth-model";
import { MARGIN as DEMO_MARGIN, type Side } from "./trade-demo";
import styles from "./exposure-controls.module.css";

type Props = {
  leverage: Leverage;
  paused?: boolean;
  subject: string;
  direction?: { side: Side; onChange: (value: Side) => void };
  onCompare?: () => void;
  onLeverage: (value: Leverage) => void;
  onToggle: () => void;
  onReset: () => void;
};

export function ExposureControls({ paused, leverage, subject, direction, onCompare, onLeverage, onToggle, onReset }: Props) {
  const help = useId();
  const sideId = useId();
  const playLabel = `${paused ? "Play" : "Pause"} ${subject} animation`;
  const resetLabel = `Reset ${subject}`;
  return (
    <figcaption className={`ui-controls ${styles.controls} ${direction ? styles.trade : ""}`}
      style={{ "--level": leverage } as CSSProperties}>
      {direction ? (
        <fieldset className={`${styles.leverage} ${styles.direction}`} disabled={paused === undefined}
          onPointerDown={onCompare} onChange={onCompare}
          style={{ "--level": direction.side === "long" ? 1 : 2 } as CSSProperties}>
          <legend className="sr-only">Simulated direction</legend>
          <span className={styles.selection} aria-hidden />
          {(["long", "short"] as const).map(side => (
            <label key={side}>
              <input className="sr-only" type="radio" name={sideId} value={side}
                checked={direction.side === side} onChange={() => direction.onChange(side)} />
              {side === "long" ? "Long" : "Short"}
            </label>
          ))}
        </fieldset>
      ) : (
        <div className={styles.margin}>
          <span>Demo margin</span>
          <strong>${DEMO_MARGIN}</strong>
        </div>
      )}
      <fieldset className={styles.leverage} disabled={paused === undefined}
        onPointerDown={onCompare} onChange={onCompare}>
        <legend className="sr-only">Simulated leverage</legend>
        <span className={styles.selection} aria-hidden />
        {LEVERAGE_STEPS.map(value => (
          <label key={value} title={`$${DEMO_MARGIN} margin → $${DEMO_MARGIN * value} position`}>
            <input className="sr-only" type="radio" name={help} value={value} checked={leverage === value}
              onChange={() => onLeverage(value)} aria-label={`${value}× leverage`} />
            {value}×
          </label>
        ))}
      </fieldset>
      {!direction && <>
        <ArrowRight className={styles.arrow} size={18} aria-hidden />
        <div className={styles.position}>
          <span>Position</span>
          <output className="sr-only">${DEMO_MARGIN * leverage} position at {leverage}× leverage</output>
          <strong aria-hidden>
            {LEVERAGE_STEPS.map(value => <span key={value}>${DEMO_MARGIN * value}</span>)}
          </strong>
        </div>
      </>}
      {direction && (
        <output className="sr-only">${DEMO_MARGIN * leverage} {direction.side} position at {leverage}× leverage</output>
      )}
      <div className={styles.playback}>
        <button type="button" disabled={paused === undefined} aria-label={playLabel} title={playLabel} onClick={onToggle}>
          {paused ? <Play size={15} aria-hidden /> : <Pause size={15} aria-hidden />}
        </button>
        <button type="button" disabled={paused === undefined} className="ui-reset" aria-label={resetLabel} title={resetLabel} onClick={onReset}>
          <RotateCcw size={15} aria-hidden />
        </button>
      </div>
    </figcaption>
  );
}

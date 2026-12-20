import { memo } from "react";
import { type Leverage } from "./depth-model";
import { MARGIN, priceTrace, quoteAt, type Side, TRADE_QUESTION, tradeAt } from "./trade-demo";
import styles from "./event-scene.module.css";

const outline = "M16 0H412a14 14 0 0 0 28 0H544Q560 0 560 16V248Q560 264 544 264H440a14 14 0 0 0-28 0H16Q0 264 0 248V16Q0 0 16 0Z";
const mark = "M0 0h76v7H0z M0 11h64v7H0z M0 22h22v7H0z M0 47h22v7H0z M0 58h64v7H0z M0 69h76v7H0z M0 33h50v9H0z";
const opening = priceTrace(0, quoteAt(0));

// Engraved linework for the backs of the tickets.
const rosette = Array.from({ length: 241 }, (_, i) => {
  const a = i * Math.PI / 120;
  const radius = 80 + 9 * Math.cos(15 * a);
  return `${i ? "L" : "M"}${(Math.cos(a) * radius).toFixed(1)} ${(Math.sin(a) * radius).toFixed(1)}`;
}).join("") + "Z";
const waves = Array.from({ length: 64 }, (_, i) =>
  `M-10 ${40 + 1.5 * i} Q60 ${-48 + 3 * i} 179 ${48 + 1.2 * i} T410 ${37 + 1.4 * i} T650 ${25 + 1.8 * i}`
).join("");
const bars = [1, 3, 1, 2, 4, 2, 1, 1, 2, 3, 1, 2, 1, 4, 2, 2, 1, 3, 1, 1, 2, 4, 1, 3, 1, 1, 2, 1, 3];

export const Printing = memo(function Printing({ id }: { id: string }) {
  return (
    <svg width="0" height="0" className={styles.defs} aria-hidden>
      <defs>
        <path id={id} d={outline} />
        <clipPath id={id + "-clip"}><use href={"#" + id} /></clipPath>
        <pattern id={id + "-dots"} width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".55" fill="#555" />
        </pattern>
        <linearGradient id={id + "-shine"} x1="0" y1=".7" x2="1" y2=".3">
          <stop stopOpacity=".085" />
          <stop offset=".47" stopColor="white" stopOpacity=".11" />
          <stop offset=".75" stopColor="#bbb" stopOpacity=".03" />
          <stop offset="1" stopColor="white" stopOpacity=".06" />
        </linearGradient>
        <path id={id + "-rose"} d={rosette} />
        <path id={id + "-tear"} d="M426 14V250" stroke="currentColor" strokeWidth="1.3" strokeDasharray="7 5" />
        <g id={id + "-back"} clipPath={`url(#${id}-clip)`}>
          <rect width="560" height="264" fill="#141414" />
          <g fill="none" stroke="currentColor" opacity=".78">
            <path d={waves} strokeWidth=".9" />
            <rect x="10" y="10" width="540" height="244" rx="10" opacity=".65" />
            <g transform="translate(115 54) scale(.72)">
              <circle r="91" fill="#111" stroke="none" />
              {Array.from({ length: 32 }, (_, i) => (
                <use key={i} href={`#${id}-rose`} transform={`rotate(${i}) scale(${.71 + i * .01})`} strokeWidth=".75" />
              ))}
              <circle r="46" strokeDasharray="1 2" strokeWidth="5" />
              <circle r="40" />
              <path fill="currentColor" stroke="none" transform="scale(.5) translate(-38,-38)" d={mark} />
            </g>
          </g>
          <use href={`#${id}-tear`} />
          <use href={"#" + id} fill="none" stroke="currentColor" strokeWidth="2.5" />
        </g>
        <g id={id + "-trace"}>
          <path d="M240 114v63m30-63v63m30-63v63m30-63v63m30-63v63m30-63v63" stroke="currentColor" strokeDasharray="1 3" opacity=".25" />
          <path d="M237 145H400" stroke="currentColor" strokeDasharray="3 4" opacity=".55" />
          <path data-trace d={opening.path} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
          <g data-marker fill="var(--color-signal)" transform={`translate(393 ${opening.end})`}>
            <circle r="10" opacity=".32" /><circle r="5" />
          </g>
        </g>
        <g id={id + "-barcode"}>
          {bars.map((width, i) => <rect key={i} x={447 + i * 3.25} y="159" width={width} height="77" />)}
        </g>
      </defs>
    </svg>
  );
});

type FaceProps = { id: string; side: Side; level: Leverage; tick: number };

export function TicketFace({ id, side, level, tick }: FaceProps) {
  const { position, whole, fraction } = tradeAt(tick, level, side);
  const long = side === "long";
  return (
    <svg viewBox="0 0 560 264" className={long ? styles.long : styles.short} fill="currentColor">
      <g clipPath={`url(#${id}-clip)`}>
        <rect width="560" height="264" fill={long ? "#f6f5f0" : "#0b0b0a"} />
        <rect x="426" width="134" height="264" fill="var(--color-signal)" />
        <rect width="426" height="264" fill={`url(#${id}-dots)`} opacity=".16" />
        <path d="M25 63H401M25 192H401" stroke="currentColor" strokeWidth="1.4" />
        <use href={`#${id}-tear`} />
        <path transform="translate(26 22) scale(.31)" d={mark} />
        <text x="63" y="42">{TRADE_QUESTION}</text>
        <text x="400" y="42" textAnchor="end">{long ? "LONG ↗" : "SHORT ↘"}</text>
        <text x="25" y="99" className={styles.priceLabel}>PRICE P&amp;L</text>
        <text key={level} x="19" y="162" className={styles.amount}>{whole}<tspan>{fraction}</tspan></text>
        <text x="400" y="99" textAnchor="end">YES 50% → {(tick / 10).toFixed(1)}%</text>
        <use href={`#${id}-trace`} />
        <text x="26" y="235">MARGIN ${MARGIN}</text>
        <path d="M174 228H235l-5-5m5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <text x="400" y="235" textAnchor="end">POSITION ${position}</text>
        <g fill="#0a0a09" textAnchor="middle">
          <text key={level} x="491" y="108" className={styles.multiple}>{level}×</text>
          <use href={`#${id}-barcode`} />
        </g>
        <use href={"#" + id} fill={`url(#${id}-shine)`} stroke="currentColor" strokeWidth="2" opacity=".76" />
      </g>
    </svg>
  );
}

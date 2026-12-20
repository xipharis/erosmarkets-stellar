"use client";

import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { ChevronDown, Pause, Play, RotateCcw } from "lucide-react";
import { OracleScene } from "./oracle-scene";
import styles from "./oracle-layers.module.css";

const LAYERS = [
  {
    title: "Data feeds",
    detail: "After trading stops, Chainlink CRE reads the market’s listed source. On testnet, Eros test signers stand in for the Chainlink network.",
  },
  {
    title: "Independent review",
    detail: "Three independent model families assess public evidence. A separate committee reviews their findings.",
  },
  {
    title: "Challenge window",
    detail: "Every proposal requires a bond. Anyone can challenge it before the deadline by posting a matching bond.",
  },
] as const;

/** An architectural illustration, independent of wallet state and live oracle reads. */
export function OracleLayers() {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const pointerFrame = useRef(0);
  const [active, setActive] = useState(0);
  const [replay, setReplay] = useState(0);
  const [reduced, setReduced] = useState(true);
  const [visible, setVisible] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const [paused, setPaused] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const playing = !reduced && visible && pageVisible && !paused;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReduced(motion.matches);
    const updatePage = () => setPageVisible(document.visibilityState === "visible");
    updateMotion();
    updatePage();
    motion.addEventListener("change", updateMotion);
    document.addEventListener("visibilitychange", updatePage);
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.15 });
    if (root.current) observer.observe(root.current);
    return () => {
      motion.removeEventListener("change", updateMotion);
      document.removeEventListener("visibilitychange", updatePage);
      observer.disconnect();
      cancelAnimationFrame(pointerFrame.current);
    };
  }, []);

  useEffect(() => {
    if (!playing || hovering || focused) return;
    const timer = setInterval(() => setActive((value) => (value + 1) % LAYERS.length), 5200);
    return () => clearInterval(timer);
  }, [playing, hovering, focused, replay]);

  function move(event: PointerEvent<HTMLDivElement>) {
    if (!playing || event.pointerType !== "mouse") return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    cancelAnimationFrame(pointerFrame.current);
    pointerFrame.current = requestAnimationFrame(() => {
      scene.current?.style.setProperty("--oracle-x", `${x * 8}px`);
      scene.current?.style.setProperty("--oracle-y", `${y * 6}px`);
      scene.current?.style.setProperty("--oracle-turn", `${x * 1.5}deg`);
    });
  }

  function resetPointer() {
    cancelAnimationFrame(pointerFrame.current);
    scene.current?.style.removeProperty("--oracle-x");
    scene.current?.style.removeProperty("--oracle-y");
    scene.current?.style.removeProperty("--oracle-turn");
  }

  const control = paused ? "Play oracle animation" : "Pause oracle animation";
  return (
    <div ref={root} className={styles.root} data-motion={playing ? "on" : "off"} data-reduced={reduced}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovering(true); }}
      onPointerLeave={() => { setHovering(false); resetPointer(); }}
      onFocus={() => setFocused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      <div data-oracle-stack className={styles.visual} onPointerMove={move} onPointerLeave={resetPointer}>
        <div ref={scene} className={styles.scene}>
          <OracleScene key={replay} active={active} playing={playing} reduced={reduced} onInspect={setActive} />
        </div>
        {!reduced && (
          <div className={`ui-controls ${styles.controls}`}>
            <button type="button" aria-label={control} title={control} onClick={() => setPaused(!paused)}>
              {paused ? <Play size={15} aria-hidden /> : <Pause size={15} aria-hidden />}
            </button>
            <button type="button" className="ui-reset" aria-label="Replay oracle animation" title="Replay oracle animation"
              onClick={() => { setPaused(false); setReplay((n) => n + 1); }}>
              <RotateCcw size={15} aria-hidden />
            </button>
          </div>
        )}
      </div>
      <div data-scroll-reveal className={styles.layers} role="group" aria-label="Explore oracle layers">
        {LAYERS.map((layer, index) => {
          const open = index === active;
          const panel = id + "-panel-" + index;
          return (
            <div key={layer.title} className={styles.layer}>
              <h3>
                <button type="button" className={styles.heading} onClick={() => setActive(index)}
                  // Expanding a row can move another heading under a stationary pointer.
                  onPointerMove={(event) => { if (!open && event.pointerType === "mouse") setActive(index); }}
                  aria-expanded={open} aria-disabled={open} aria-controls={panel}>
                  <span className={styles.number} aria-hidden>0{index + 1}</span>
                  {layer.title}
                  <ChevronDown size={19} aria-hidden />
                </button>
              </h3>
              <div id={panel} className={styles.details} inert={!open}>
                <div className={styles.panel}>
                  <p>{layer.detail}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

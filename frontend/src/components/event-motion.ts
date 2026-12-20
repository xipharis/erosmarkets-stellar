import { gsap } from "gsap";
import { ENTRY, HIGH, LOW, priceTrace, quoteAt } from "./trade-demo";

type Callbacks = {
  onTick: (tick: number) => void;
  onCompare: () => void;
  onPause: (paused: boolean) => void;
  onReset: () => void;
};

export function mountTrade(stage: HTMLDivElement, callbacks: Callbacks) {
  const deck = stage.querySelector<HTMLElement>("[data-deck]")!;
  const line = stage.querySelector<SVGPathElement>("[data-trace]")!;
  const point = stage.querySelector<SVGGElement>("[data-marker]")!;
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const controller = new AbortController();
  const { signal } = controller;
  let reduced = preference.matches;
  let paused = reduced, visible = false, running = false;
  let comparing = !reduced;
  let time = 0, motion = 0, hold = 1.65, tick = quoteAt(0), drawn = -1;
  let manualPrice = tick, blend = 1;
  let yaw = 0, pitch = 0, targetYaw = 0, targetPitch = 0;
  let pointer: { id: number; x: number; y: number; dragging: boolean } | undefined;

  function stop() {
    gsap.ticker.remove(update);
    running = false;
  }
  function wake() {
    if (!visible || document.hidden || running) return;
    running = true;
    gsap.ticker.add(update);
  }

  function update(_clock: number, elapsed: number) {
    const dt = Math.min(.05, elapsed / 1000);
    // Show 1× and 3× at the same opening quote, once. User input takes
    // priority, including a click on the already selected multiplier.
    if (comparing && hold <= 0) {
      comparing = false;
      hold = 2.3;
      callbacks.onCompare();
    }
    const playing = !paused && hold <= 0;
    if (!paused) {
      hold = Math.max(0, hold - dt);
      if (!reduced) motion += dt;
      if (playing) {
        time += dt * 2.6;
        // Rejoin the replay smoothly after the user has dragged the price.
        blend = reduced ? 1 : Math.min(1, blend + dt / .65);
        const weight = blend * blend * (3 - 2 * blend);
        tick = Math.round(manualPrice + (quoteAt(time) - manualPrice) * weight);
      }
    }
    if (playing || drawn !== tick) {
      const { path, end } = priceTrace(time, tick);
      line.setAttribute("d", path);
      point.setAttribute("transform", `translate(393 ${end})`);
      if (tick !== drawn) callbacks.onTick(tick);
      drawn = tick;
    }

    const approach = (from: number, to: number) =>
      reduced || Math.abs(from - to) < .001 ? to : to + (from - to) * Math.exp(-8 * dt);
    yaw = approach(yaw, targetYaw);
    pitch = approach(pitch, targetPitch);
    const drift = Math.sin(motion * .82);
    deck.style.transform = `translateY(${drift * .82}%) rotateX(${pitch + drift * 2}deg)
      rotateY(${yaw + Math.sin(motion * .57) * 3}deg) rotateZ(${Math.sin(motion * .66) * 1.1}deg)`;
    if (paused && yaw === targetYaw && pitch === targetPitch) stop();
  }

  function syncVisibility() {
    if (visible && !document.hidden) wake();
    else stop();
  }
  const viewport = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncVisibility();
  });
  viewport.observe(stage);
  document.addEventListener("visibilitychange", syncVisibility, { signal });

  function setPaused(value: boolean) {
    comparing = false;
    if (value === paused) return;
    paused = value;
    callbacks.onPause(paused);
    wake();
  }
  function toggle() {
    hold = 0;
    setPaused(!paused);
  }
  function reset() {
    time = motion = yaw = pitch = targetYaw = targetPitch = 0;
    hold = 1;
    tick = quoteAt(0);
    blend = 1;
    drawn = -1;
    setPaused(reduced);
    callbacks.onReset();
    wake();
  }
  preference.addEventListener("change", e => {
    reduced = e.matches;
    reset();
  }, { signal });
  if (reduced) callbacks.onCompare();
  callbacks.onPause(paused);

  function setPrice(value: number) {
    setPaused(true);
    tick = Math.min(HIGH, Math.max(LOW, Math.round(value)));
    manualPrice = tick;
    blend = 0;
    wake();
  }
  function pick(e: PointerEvent) {
    const rect = stage.getBoundingClientRect();
    const offset = (e.clientX - rect.left) / rect.width - .5;
    setPrice(ENTRY + offset * (HIGH - LOW) / .8);
  }
  stage.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0 || pointer) return;
    comparing = false;
    stage.setPointerCapture(e.pointerId);
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: e.pointerType === "mouse" };
    if (pointer.dragging) pick(e);
  }, { signal });
  stage.addEventListener("pointermove", e => {
    if (pointer) {
      if (e.pointerId !== pointer.id) return;
      const dx = Math.abs(e.clientX - pointer.x);
      if (!pointer.dragging && (dx < 6 || dx < Math.abs(e.clientY - pointer.y))) return;
      pointer.dragging = true;
      pick(e);
    } else if (!reduced && e.pointerType === "mouse") {
      const r = stage.getBoundingClientRect();
      targetYaw = ((e.clientX - r.left) / r.width - .5) * 20;
      targetPitch = (.5 - (e.clientY - r.top) / r.height) * 20;
      wake();
    }
  }, { signal });
  stage.addEventListener("pointerup", e => {
    if (pointer?.id === e.pointerId && (pointer.dragging || Math.abs(e.clientY - pointer.y) < 6)) pick(e);
  }, { signal });
  stage.addEventListener("lostpointercapture", e => {
    if (pointer?.id === e.pointerId) pointer = undefined;
  }, { signal });
  stage.addEventListener("pointerleave", () => {
    targetYaw = targetPitch = 0;
    wake();
  }, { signal });
  stage.addEventListener("focus", () => {
    if (!pointer && stage.matches(":focus-visible")) setPaused(true);
  }, { signal });
  stage.addEventListener("keydown", e => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    switch (e.key) {
      case "ArrowLeft": case "ArrowDown": setPrice(tick - 1); break;
      case "ArrowRight": case "ArrowUp": setPrice(tick + 1); break;
      case "PageDown": setPrice(tick - 10); break;
      case "PageUp": setPrice(tick + 10); break;
      case "Home": setPrice(LOW); break;
      case "End": setPrice(HIGH); break;
      case "Escape": reset(); return;
      case " ": if (!e.repeat) toggle(); break;
      default: return;
    }
    e.preventDefault();
  }, { signal });
  return {
    reset, toggle,
    // Compare direction and leverage at exactly the same price.
    holdQuote() { comparing = false; hold = 2.8; },
    destroy() {
      stop();
      controller.abort();
      viewport.disconnect();
    },
  };
}

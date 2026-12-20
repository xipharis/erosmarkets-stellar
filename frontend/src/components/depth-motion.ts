import { clampTick, MAX_TICK, midTick, MIN_TICK } from "./depth-model";
import { camera, depthRenderer, HEIGHT, pickTick, WIDTH } from "./depth-renderer";

export function mountDepth(canvas: HTMLCanvasElement, onPrice: (tick: number, x: number) => void,
  onPause: (paused: boolean) => void, onReset: () => void) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const draw = depthRenderer(ctx);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const { signal } = events;

  let time = 0, previous = 0, frame = 0;
  let visible = true, paused = reduced.matches, small = false;
  let tick = midTick(time), target = tick;
  let wasPaused: boolean | undefined;
  let tiltX = 0, tiltY = 0, aimX = 0, aimY = 0;

  function schedule() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(update);
  }

  function update(now: number) {
    frame = 0;
    const dt = previous ? Math.min(.05, (now - previous) / 1000) : 0;
    previous = now;
    if (!paused) {
      time += dt;
      target = midTick(time);
    }
    const glide = reduced.matches ? 1 : 1 - Math.exp(-8 * dt);
    tiltX += (aimX - tiltX) * glide;
    tiltY += (aimY - tiltY) * glide;
    tick += (target - tick) * (reduced.matches ? 1 : 1 - Math.exp(-20 * dt));
    if (Math.abs(tick - target) < .05) tick = target;

    const x = draw(camera(tiltX, tiltY), time, tick, small);
    onPrice(clampTick(tick), x);
    if (paused !== wasPaused) {
      onPause(paused);
      wasPaused = paused;
    }
    if (!paused || tick !== target || Math.abs(aimX - tiltX) + Math.abs(aimY - tiltY) > .001) schedule();
    else previous = 0;
  }

  function syncVisibility() {
    previous = 0;
    if (visible && !document.hidden) schedule();
    else {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  const viewport = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncVisibility();
  });
  viewport.observe(canvas);
  document.addEventListener("visibilitychange", syncVisibility, { signal });
  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    // Supersample thin mesh lines even on standard-density screens.
    const ratio = Math.min(2, Math.max(1.5, window.devicePixelRatio));
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
    small = width < 500;
    schedule();
  });
  resize.observe(canvas);

  function setPrice(value: number) {
    paused = true;
    target = clampTick(value);
    schedule();
  }

  function toggle() {
    paused = !paused;
    target = tick;
    schedule();
  }

  function reset() {
    time = 0;
    previous = 0;
    target = midTick(0);
    aimX = aimY = 0;
    paused = reduced.matches;
    onReset();
    schedule();
  }
  reduced.addEventListener("change", reset, { signal });

  // Wait for a horizontal gesture before changing the book on a touch scroll.
  let pointer: { id: number; x: number; y: number; dragging: boolean } | undefined;
  function pick(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    setPrice(pickTick(camera(tiltX, tiltY), (e.clientX - rect.left) * WIDTH / rect.width));
  }
  canvas.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0 || pointer) return;
    canvas.setPointerCapture(e.pointerId);
    aimX = tiltX;
    aimY = tiltY;
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: e.pointerType === "mouse" };
    if (pointer.dragging) pick(e);
  }, { signal });
  canvas.addEventListener("pointermove", e => {
    if (pointer) {
      if (e.pointerId !== pointer.id) return;
      if (!pointer.dragging) {
        const dx = Math.abs(e.clientX - pointer.x);
        if (dx < 6 || dx < Math.abs(e.clientY - pointer.y)) return;
        pointer.dragging = true;
      }
      pick(e);
    } else if (e.pointerType === "mouse" && !reduced.matches) {
      const rect = canvas.getBoundingClientRect();
      aimX = 2 * (e.clientX - rect.left) / rect.width - 1;
      aimY = 2 * (e.clientY - rect.top) / rect.height - 1;
      schedule();
    }
  }, { signal });
  canvas.addEventListener("pointerup", e => {
    if (pointer?.id !== e.pointerId) return;
    if (pointer.dragging || Math.abs(e.clientY - pointer.y) < 6) pick(e);
  }, { signal });
  canvas.addEventListener("lostpointercapture", e => {
    if (pointer?.id === e.pointerId) pointer = undefined;
  }, { signal });
  canvas.addEventListener("pointerleave", () => {
    aimX = aimY = 0;
    schedule();
  }, { signal });

  // Hold the quote steady for keyboard and screen reader users.
  canvas.addEventListener("focus", () => {
    if (canvas.matches(":focus-visible") && !pointer) setPrice(tick);
  }, { signal });
  canvas.addEventListener("keydown", e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    switch (e.key) {
      case "ArrowLeft": case "ArrowDown": setPrice(tick - 10); break;
      case "ArrowRight": case "ArrowUp": setPrice(tick + 10); break;
      case "Home": setPrice(MIN_TICK); break;
      case "End": setPrice(MAX_TICK); break;
      case " ": e.preventDefault(); if (!e.repeat) toggle(); return;
      case "Escape": reset(); return;
      default: return;
    }
    tick = target;
    e.preventDefault();
  }, { signal });

  return {
    toggle, reset,
    destroy() {
      events.abort();
      cancelAnimationFrame(frame);
      viewport.disconnect();
      resize.disconnect();
    },
  };
}

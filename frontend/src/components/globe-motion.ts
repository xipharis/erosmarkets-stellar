import { gsap } from "gsap";
import { cities, HOME, type View } from "./globe-geometry";
import { globeRenderer } from "./globe-renderer";

const clampLatitude = (angle: number) => Math.max(-78, Math.min(78, angle));
const wrap = (angle: number) => angle - 360 * Math.round(angle / 360);

export function mountGlobe(canvas: HTMLCanvasElement, report: (city: number, paused: boolean) => void) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const renderer = globeRenderer(canvas, ctx);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const view = { ...HOME };
  let target: View | null = null;
  let selected = -1, hover = -1, time = 0;
  let speed = 0, tiltSpeed = 0;
  let drag: { id: number; x: number; y: number; at: number; moved: boolean } | null = null;
  let paused = reduced.matches, visible = false;
  const draw = () => renderer.draw(view, time, hover >= 0 ? hover : selected);

  function update(_time: number, elapsed: number) {
    const dt = Math.min(elapsed / 1000, 0.05);
    if (target) {
      const advance = 1 - Math.exp(-dt * 7);
      const dx = wrap(target.longitude - view.longitude), dy = target.latitude - view.latitude;
      view.longitude += advance * dx;
      view.latitude += advance * dy;
      if (Math.abs(dx) + Math.abs(dy) < 0.05) {
        view.latitude = target.latitude;
        view.longitude = target.longitude;
        target = null;
        sync();
      }
    } else if (!drag && hover < 0) {
      const drift = paused ? 0 : 2.4;
      const decay = Math.exp(-dt * 4);
      speed = drift + (speed - drift) * decay;
      tiltSpeed *= decay;
      view.longitude = wrap(view.longitude + dt * speed);
      view.latitude = clampLatitude(view.latitude + dt * tiltSpeed);
    }
    if (!paused) time += dt;
    draw();
  }

  function sync() {
    gsap.ticker.remove(update);
    if (visible && !document.hidden && (!paused || target)) gsap.ticker.add(update);
    report(hover >= 0 ? hover : selected, paused);
    draw();
  }

  function moveTo(point: View) {
    speed = tiltSpeed = 0;
    if (reduced.matches) {
      view.latitude = point.latitude;
      view.longitude = point.longitude;
      target = null;
    } else target = point;
    sync();
  }

  function select(index: number) {
    hover = -1;
    selected = (index + cities.length) % cities.length;
    paused = true;
    moveTo(cities[selected]);
  }

  function reset() {
    hover = selected = -1;
    paused = reduced.matches;
    moveTo(HOME);
  }

  function toggle() {
    paused = !paused;
    hover = selected = -1;
    target = null;
    speed = tiltSpeed = 0;
    sync();
  }

  function down(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, moved: false };
    target = null;
    speed = tiltSpeed = 0;
  }

  function move(event: PointerEvent) {
    if (!drag) {
      if (event.pointerType !== "mouse" || target) return;
      const hit = renderer.hit(event.clientX, event.clientY);
      if (hover !== hit) {
        hover = hit;
        canvas.style.cursor = hit < 0 ? "" : "pointer";
        sync();
      }
      return;
    }
    if (drag.id !== event.pointerId) return;
    const x = event.clientX - drag.x, y = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(x, y) < 4) return;
    const degrees = 185 / canvas.clientWidth;
    const dt = Math.max(10, event.timeStamp - drag.at);
    view.longitude = wrap(view.longitude - x * degrees);
    view.latitude = clampLatitude(view.latitude + y * degrees);
    speed = Math.max(-140, Math.min(140, -x * degrees * 1000 / dt));
    tiltSpeed = Math.max(-85, Math.min(85, y * degrees * 1000 / dt));
    if (!drag.moved) {
      hover = selected = -1;
      canvas.style.cursor = "grabbing";
      sync();
    }
    drag = { ...drag, x: event.clientX, y: event.clientY, at: event.timeStamp, moved: true };
    if (paused) draw();
  }

  function release(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    const { moved, at } = drag;
    drag = null;
    canvas.style.cursor = "";
    if (paused || event.timeStamp - at > 80 || event.type !== "pointerup") speed = tiltSpeed = 0;
    const hit = !moved && event.type === "pointerup" ? renderer.hit(event.clientX, event.clientY) : -1;
    if (hit >= 0) select(hit);
    else sync();
  }

  function leave() {
    if (hover < 0) return;
    hover = -1;
    canvas.style.cursor = "";
    sync();
  }
  function key(event: KeyboardEvent) {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") select(selected + 1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") select(selected < 0 ? cities.length - 1 : selected - 1);
    else if (event.key === "Home" || event.key === "Escape") reset();
    else if (event.key === " ") toggle();
    else return;
    event.preventDefault();
  }
  const controller = new AbortController();
  const options = { signal: controller.signal };
  canvas.addEventListener("pointerdown", down, options);
  canvas.addEventListener("pointermove", move, options);
  canvas.addEventListener("pointerup", release, options);
  canvas.addEventListener("lostpointercapture", release, options);
  canvas.addEventListener("pointerleave", leave, options);
  canvas.addEventListener("keydown", key, options);
  reduced.addEventListener("change", reset, options);
  document.addEventListener("visibilitychange", sync, options);
  const resize = new ResizeObserver(() => { renderer.resize(); draw(); });
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
  resize.observe(canvas);
  observer.observe(canvas);
  sync();
  return {
    toggle, reset,
    destroy() {
      gsap.ticker.remove(update);
      controller.abort();
      resize.disconnect();
      observer.disconnect();
    },
  };
}

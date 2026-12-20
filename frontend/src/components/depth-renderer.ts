import { LEVELS, ROWS, depthHistory, HALF_SPREAD } from "./depth-model";

export const WIDTH = 700, HEIGHT = 520;
const SIGNAL = "#ff5a36";
const TAU = Math.PI * 2;
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
type Point = { x: number; y: number };

// The front edge is the current book. Project price, resting size and age
// into the same camera space for the mesh, its axes and pointer picking.
export function camera(tiltX: number, tiltY: number) {
  const yaw = .16 + tiltX * .09, pitch = .50 + tiltY * .05;
  const c = Math.cos(yaw), s = Math.sin(yaw), h = Math.sin(pitch), v = Math.cos(pitch);
  return (tick: number, size: number, age: number, point: Point = { x: 0, y: 0 }) => {
    const x = (tick - 500) * .525, z = (age - .5) * 416;
    const depth = z * c - x * s;
    const k = 1 / (1 + (depth * v + size * h) / 1950);
    point.x = 350 + (x * c + z * s) * k;
    point.y = 325 - (depth * h + size * v) * k;
    return point;
  };
}

type Project = ReturnType<typeof camera>;
const sides = ["bids", "asks"] as const;
const profile = () => Array.from({ length: LEVELS + 1 }, () => ({ x: 0, y: 0 }));

export function pickTick(project: Project, x: number) {
  // A perspective projection is not linear along the price axis.
  let low = 0, high = 1000;
  while (high - low > 1) {
    const tick = (low + high) >> 1;
    if (project(tick, 0, 0).x < x) low = tick;
    else high = tick;
  }
  return x - project(low, 0, 0).x < project(high, 0, 0).x - x ? low : high;
}

export function depthRenderer(ctx: CanvasRenderingContext2D) {
  const history = depthHistory();
  // Reuse two adjacent profiles per side instead of allocating the full mesh every frame.
  const mesh = { bids: [profile(), profile()], asks: [profile(), profile()] };
  const line = (a: Point, b: Point) => {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  };

  function grid(project: Project, small: boolean, price: number) {
    ctx.lineWidth = .85;
    ctx.strokeStyle = "#72727266";
    ctx.beginPath();
    for (let i = 0; i <= 1000; i += 100) line(project(i, 0, 0), project(i, 0, 1));
    for (let i = 0; i <= 8; i++) line(project(0, 0, i / 8), project(1000, 0, i / 8));
    ctx.stroke();
    ctx.strokeStyle = "#a8a8a8aa";
    ctx.beginPath();
    for (let i = 0; i <= 1000; i += 10) {
      line(project(i, 0, 0), project(i, 0, i % 100 ? -.018 : -.04));
    }
    ctx.stroke();
    ctx.font = `${small ? 21 : 14}px monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const side of sides) {
      const buy = side === "bids";
      const p = project((price + (buy ? 0 : 1000)) / 2, 0, small ? -.14 : -.12);
      ctx.fillStyle = buy ? "#d4d4d4" : "#ff7650";
      ctx.fillText(side.toUpperCase(), Math.max(38, p.x), Math.min(HEIGHT - 14, p.y));
    }
    ctx.fillStyle = "#aaa";
    for (const tick of [0, 1000]) {
      const p = project(tick, 0, 1);
      ctx.setLineDash([2, 6]);
      ctx.strokeStyle = "#818181";
      ctx.beginPath();
      line(p, project(tick, 215, 1));
      ctx.stroke();
      ctx.setLineDash([]);
      for (let i = 0; i <= 200; i += 50) {
        const q = project(tick, i, 1);
        ctx.fillRect(q.x - 3, q.y, 7, 1);
      }
    }
  }

  function marker(cursor: Point, time: number, small: boolean) {
    ctx.save();
    ctx.strokeStyle = "#ff805d";
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    line(cursor, { x: cursor.x, y: 14 });
    ctx.stroke();
    ctx.setLineDash([]);

    // A horizontal grip follows the spread along the front price axis.
    const scale = small ? 1.4 : 1;
    ctx.translate(cursor.x, cursor.y);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.roundRect(-23, -12, 46, 24, 12);
    ctx.fillStyle = "#050505";
    ctx.fill();
    ctx.strokeStyle = SIGNAL;
    ctx.stroke();
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#fff";
    ctx.beginPath();
    const slide = 1 - Math.cos(time * 3);
    for (const sign of [-1, 1]) {
      const x = sign * (10 + slide);
      ctx.moveTo(x, -3.5);
      ctx.lineTo(x + sign * 3.5, 0);
      ctx.lineTo(x, 3.5);
    }
    ctx.stroke();
    ctx.fillStyle = SIGNAL;
    ctx.beginPath();
    ctx.arc(0, 0, 3.5, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function draw(project: Project, time: number, tick: number, small: boolean) {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.lineJoin = "round";
    grid(project, small, tick);
    const { frames, blend } = history(time);
    const base = mix(frames[1].mid, frames[0].mid, blend);
    const range = Math.min(1, tick / 350, (1000 - tick) / 350);
    const cursor = project(tick, 0, 0);
    let last: Point | undefined;
    // Back-to-front silhouettes hide occluded grid lines without a depth buffer.
    for (let row = ROWS; row >= 0; row--) {
      const age = row / ROWS;
      const a = frames[row + 1], b = frames[row];
      const mid = tick + (mix(a.mid, b.mid, blend) - base) * range;
      const point = project(mid, 0, age);
      if (last) {
        ctx.beginPath();
        line(last, point);
        ctx.strokeStyle = SIGNAL;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      last = point;
      const light = 1 - age * .62;
      const envelope = (.42 + .61 * Math.sin(age * Math.PI)) * Math.min(1, .34 + (1 - age) * 4);
      for (const side of sides) {
        const buy = side === "bids";
        const color = buy ? "244,245,246" : "255,90,54";
        const edge = buy ? 0 : 1000;
        const start = buy ? mid - HALF_SPREAD : mid + HALF_SPREAD;
        const points = mesh[side][row % 2], previous = mesh[side][1 - row % 2];
        ctx.beginPath();
        for (let i = 0; i <= LEVELS; i++) {
          const size = Math.min(246, mix(a[side][i], b[side][i], blend)) * envelope;
          const point = project(mix(start, edge, i / LEVELS), size, age, points[i]);
          ctx.lineTo(point.x, point.y);
        }
        const floor = project(start, 0, age);
        ctx.lineTo(floor.x, floor.y);
        ctx.fillStyle = buy ? "#090909" : "#170603";
        ctx.fill();
        ctx.lineWidth = row === 0 ? 2.2 : (row % 8 ? 1 : 1.25);
        ctx.strokeStyle = row === 0 ? (buy ? "#fff" : "#ff916a") : `rgba(${color},${light * 1.18})`;
        ctx.stroke();

        ctx.lineWidth = row ? .7 : 1;
        ctx.strokeStyle = `rgba(${color},${light * (row ? .32 : .78)})`;
        ctx.beginPath();
        for (let i = 0; i < LEVELS; i += row ? 2 : 1) {
          if (!row) line(points[i], project(mix(start, edge, i / LEVELS), 0, age));
          else if (row < ROWS) line(points[i], previous[i]);
        }
        ctx.stroke();
        if (row % 4 === 0) {
          ctx.fillStyle = `rgba(${color},${light})`;
          for (let i = 0; i < LEVELS; i += 4) {
            const p = points[i];
            ctx.fillRect(p.x - .85, p.y - .85, 1.7, 1.7);
          }
        }
      }
    }

    marker(cursor, time, small);
    return cursor.x / WIDTH;
  }

  return draw;
}

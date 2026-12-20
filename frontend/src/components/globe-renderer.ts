import { camera, cities, grid, routes, surface, type View } from "./globe-geometry";

const R = 237;
const ORANGE = "#ff5a36";
const TAU = Math.PI * 2;

// Rasterize the point cloud in one pass. This keeps thousands of individual
// canvas paths out of the frame loop and works without a GPU context.
function drawLand(frame: ImageData, points: Float32Array, basis: number[]) {
  const { data, width } = frame;
  const center = width / 2, radius = center - 4;
  const [a,b,c,d,e,f,g,h,k] = basis;
  data.fill(0);
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2];
    const depth = g*x + h*y + k*z;
    if (depth <= 0) continue;
    const u = a*x + b*y + c*z, v = d*x + e*y + f*z;
    const light = Math.min(255, 150 - u*65 - v*102 + depth*48 + (1-depth)**4 * 65);
    const size = radius / R * (0.68 + 0.54 * Math.sqrt(depth));
    const cx = center + u*radius, cy = center + v*radius;
    const extent = size + 0.5;
    for (let j = Math.ceil(cy - extent); j <= cy + extent; j++) {
      const dy = (j - cy) ** 2;
      for (let l = Math.ceil(cx - extent); l <= cx + extent; l++) {
        const cover = extent - Math.sqrt(dy + (l - cx) ** 2);
        const p = (j * width + l) * 4;
        if (cover <= 0 || data[p + 3] >= cover * light) continue;
        data[p] = data[p + 1] = data[p + 2] = 255;
        data[p + 3] = Math.min(1, cover) * light;
      }
    }
  }
}

export function globeRenderer(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  const points = surface();
  const pins = cities.map(() => ({ x: 0, y: 0, visible: false }));
  let frame: ImageData;
  let scale = 1;

  function resize() {
    scale = Math.min(2, Math.max(1, canvas.clientWidth * Math.max(1.5, window.devicePixelRatio) / 696));
    canvas.width = Math.round(696 * scale);
    canvas.height = Math.round(568 * scale);
    const side = Math.round(R * scale) * 2 + 8;
    frame = ctx.createImageData(side, side);
    ctx.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2);
  }

  function draw(view: View, time: number, selected: number) {
    const basis = camera(view);
    const [a,b,c,d,e,f,g,h,k] = basis;
    ctx.clearRect(-350, -286, 700, 572);
    drawLand(frame, points, basis);
    ctx.putImageData(frame, (canvas.width - frame.width) / 2, (canvas.height - frame.height) / 2);

    function project([x,y,z]: number[]) {
      const u = a*x + b*y + c*z, v = d*x + e*y + f*z;
      return { x: u * R, y: v * R, visible: g*x + h*y + k*z > 0 || u*u + v*v > 1.0001 };
    }
    function trace(path: number[][]) {
      let penDown = false;
      for (const point of path) {
        const p = project(point);
        if (p.visible) {
          if (penDown) ctx.lineTo(p.x, p.y);
          else ctx.moveTo(p.x, p.y);
        }
        penDown = p.visible;
      }
    }
    function dot(x: number, y: number, r: number, fill: string, stroke?: string) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.stroke();
      }
    }

    ctx.beginPath();
    grid.forEach(trace);
    ctx.strokeStyle = "rgba(255,255,255,.19)";
    ctx.lineWidth = 0.65;
    ctx.stroke();
    routes.forEach(({from, to, path}, i) => {
      const highlighted = selected === from || selected === to;
      ctx.globalAlpha = highlighted ? 1 : selected >= 0 ? 0.22 : 0.83;
      ctx.beginPath();
      trace(path);
      ctx.strokeStyle = ORANGE;
      ctx.lineWidth = highlighted ? 2.2 : 1.35;
      ctx.stroke();
      const step = ((time / (3 + i % 4) + i * 0.39) % 1) * (path.length - 1);
      const j = Math.floor(step), t = step - j;
      const p = project(path[j].map((value, axis) => value + (path[j+1][axis] - value) * t));
      if (p.visible) {
        dot(p.x, p.y, 5, "#ff5a3638");
        dot(p.x, p.y, 2.25, "#fff");
      }
    });
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.3;
    cities.forEach(({point}, i) => {
      const p = pins[i] = project(point);
      if (!p.visible) return;
      const focus = selected === i;
      const pulse = (time * 0.48 + i * 0.35) % 1;
      dot(p.x, p.y, focus ? 15 : 11, "#000c", ORANGE);
      dot(p.x, p.y, focus ? 7 : 4.5, focus ? "#fff" : ORANGE);
      ctx.globalAlpha = (1 - pulse) * 0.85;
      dot(p.x, p.y, 12 + pulse * 14, "transparent", ORANGE);
      ctx.globalAlpha = 1;
    });
  }

  function hit(x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    const ratio = 696 / rect.width;
    const u = (x - rect.left) * ratio - 348, v = (y - rect.top) * ratio - 284;
    let nearest = -1, distance = Math.max(18, ratio * 17);
    pins.forEach((p, i) => {
      const delta = Math.hypot(p.x - u, p.y - v);
      if (p.visible && delta < distance) { distance = delta; nearest = i; }
    });
    return nearest;
  }
  resize();
  return { draw, resize, hit };
}

import land from "./globe-land.json";

export const RAD = Math.PI / 180;
export const HOME = { longitude: -34, latitude: 21 };
export type View = typeof HOME;
type Point = [number, number, number];

function sphere(latitude: number, longitude: number): Point {
  const ring = Math.cos(latitude * RAD);
  return [ring * Math.sin(longitude * RAD), -Math.sin(latitude * RAD), ring * Math.cos(longitude * RAD)];
}

function city(name: string, latitude: number, longitude: number, zone: string) {
  return { name, latitude, longitude, zone, point: sphere(latitude, longitude) };
}

export const cities = [
  city("New York", 40.71, -74.01, "America/New_York"),
  city("São Paulo", -23.55, -46.63, "America/Sao_Paulo"),
  city("London", 51.51, -0.13, "Europe/London"),
  city("Lagos", 6.52, 3.38, "Africa/Lagos"),
  city("Cairo", 30.04, 31.24, "Africa/Cairo"),
  city("Mumbai", 19.08, 72.88, "Asia/Kolkata"),
  city("Singapore", 1.29, 103.85, "Asia/Singapore"),
  city("Tokyo", 35.68, 139.69, "Asia/Tokyo"),
  city("Sydney", -33.87, 151.21, "Australia/Sydney"),
  city("Auckland", -36.85, 174.76, "Pacific/Auckland"),
  city("Honolulu", 21.31, -157.86, "Pacific/Honolulu"),
  city("Seattle", 47.61, -122.33, "America/Los_Angeles"),
  city("Los Angeles", 34.05, -118.24, "America/Los_Angeles"),
  city("Lima", -12.05, -77.04, "America/Lima"),
];

// Sample real 3D arcs, raising the midpoint of longer flights further above the surface.
function flight(a: Point, b: Point) {
  const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // Leave room for the moving dot even when the arc points straight up or down.
  const height = Math.min(distance * 0.19, 0.17);
  return Array.from({ length: 81 }, (_, i): Point => {
    const t = i / 80;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    const z = a[2] + (b[2] - a[2]) * t;
    const scale = (1 + height * 4 * t * (1 - t)) / Math.hypot(x, y, z);
    return [x * scale, y * scale, z * scale];
  });
}

export const routes = [
  [0, 2], [0, 1], [1, 3], [2, 3], [2, 4], [3, 5], [4, 5], [5, 6], [5, 7],
  [6, 8], [7, 8], [7, 11], [8, 9], [9, 10], [10, 7], [10, 12], [11, 12],
  [11, 0], [12, 13], [13, 1], [13, 9],
].map(([from, to]) => ({ from, to, path: flight(cities[from].point, cities[to].point) }));

// Natural Earth 1:110m land. Each latitude row stores its sample count followed by
// the start/end column pairs on land. Equal arc spacing avoids polar clustering.
export function surface() {
  const dots: number[] = [];
  land.forEach(([count, ...runs], row) => {
    const latitude = (row + 0.5) / land.length * 180 - 90;
    for (let i = 0; i < runs.length; i += 2) {
      for (let j = runs[i]; j < runs[i + 1]; j++) {
        dots.push(...sphere(latitude, j / count * 360 - 180));
      }
    }
  });
  return new Float32Array(dots);
}

export const grid = [
  ...Array.from({ length: 12 }, (_, i) => Array.from({ length: 121 }, (_, j) => sphere(j * 3, i * 15))),
  ...Array.from({ length: 11 }, (_, i) => Array.from({ length: 121 }, (_, j) => sphere(i * 15 - 75, j * 3))),
];

// Camera basis for the orthographic projection, with a slight axial tilt.
export function camera({ longitude, latitude }: View) {
  const a = longitude * RAD, b = latitude * RAD, c = -13 * RAD;
  const x = Math.cos(a), z = Math.sin(a), u = Math.cos(b), v = Math.sin(b);
  const s = Math.sin(c), t = Math.cos(c);
  return [
    t * x - s * v * z, -s * u, -t * z - s * v * x,
    s * x + t * v * z, t * u, -s * z + t * v * x,
    u * z, -v, u * x,
  ];
}

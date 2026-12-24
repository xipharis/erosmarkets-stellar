import assert from "node:assert/strict";
import { test } from "node:test";
import { camera, cities, routes, surface } from "../src/components/globe-geometry.ts";

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `expected ${expected}, received ${actual}`);
}

test("centering each city brings its marker to the front of the sphere", () => {
  for (const city of cities) {
    const basis = camera(city);
    const dot = (i) => city.point.reduce((sum, component, j) => sum + component * basis[i + j], 0);
    close(dot(0), 0);
    close(dot(3), 0);
    close(dot(6), 1);
    assert.doesNotThrow(() => new Intl.DateTimeFormat("en-US", { timeZone: city.zone }));
  }
});

test("all land points are on the unit sphere", () => {
  const points = surface();
  assert.ok(points.length > 0);
  for (let i = 0; i < points.length; i += 3) {
    close(Math.hypot(points[i], points[i + 1], points[i + 2]), 1);
  }
});

test("routes connect city markers and clear the surface between them", () => {
  for (const { from, to, path } of routes) {
    for (let axis = 0; axis < 3; axis++) {
      close(path[0][axis], cities[from].point[axis]);
      close(path.at(-1)[axis], cities[to].point[axis]);
    }
    assert.ok(path.slice(1, -1).every((point) => Math.hypot(...point) > 1));
  }
});

test("route dots stay inside the canvas at every rotation", () => {
  // A rotation can align any point with the shorter axis of the 696 × 568 canvas.
  const radius = 237, dotRadius = 5;
  for (const { path } of routes) {
    assert.ok(path.every((point) => Math.hypot(...point) * radius + dotRadius < 568 / 2));
  }
});

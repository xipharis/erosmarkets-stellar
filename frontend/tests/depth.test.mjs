import assert from "node:assert/strict";
import { test } from "node:test";
import {
  depthHistory, INTERVAL, LEVELS, MAX_TICK, midTick, MIN_TICK, quotes, ROWS,
} from "../src/components/depth-model.ts";
import { camera, HEIGHT, pickTick, WIDTH } from "../src/components/depth-renderer.ts";

test("simulated YES quotes stay inside the market and straddle the displayed odds", () => {
  assert.deepEqual(quotes(midTick(0)), { bid: 610, mid: 615, ask: 620 });
  for (let t = -30; t <= 120; t += .1) {
    assert.ok(midTick(t) >= MIN_TICK && midTick(t) <= MAX_TICK);
  }
  for (let price = -1; price <= 1001; price += .5) {
    const { bid, mid, ask } = quotes(price);
    assert.ok([bid, mid, ask].every(Number.isInteger));
    assert.ok(0 < bid && bid < mid && mid < ask && ask < 1000);
    assert.equal((bid + ask) / 2, mid);
  }
});

test("history advances without a jump and replays the same book after reset", () => {
  const history = depthHistory();
  const initial = structuredClone(history(0).frames);
  assert.equal(initial.length, ROWS + 2);
  for (const { bids, asks } of initial) {
    for (const side of [bids, asks]) {
      assert.equal(side.length, LEVELS + 1);
      assert.ok(side.every(size => Number.isFinite(size) && size >= 0));
    }
  }
  const before = history(INTERVAL - .000001);
  assert.ok(before.blend > .999);
  const next = history(INTERVAL);
  assert.equal(next.blend, 0);
  assert.deepEqual(next.frames.slice(1), initial.slice(0, -1));
  assert.deepEqual(history(120).frames, depthHistory()(120).frames);
  assert.deepEqual(history(0).frames, initial);
});

test("dragging along the projected front edge selects the same price at every camera angle", () => {
  for (const x of [-1, 0, 1]) {
    for (const y of [-1, 0, 1]) {
      const project = camera(x, y);
      for (let tick = 0; tick <= 1000; tick++) {
        const p = project(tick, 0, 0);
        assert.ok(p.x >= 0 && p.x <= WIDTH && p.y > 0 && p.y < HEIGHT);
        assert.equal(pickTick(project, p.x), tick);
      }
      assert.equal(pickTick(project, -100), 0);
      assert.equal(pickTick(project, WIDTH + 100), 1000);
    }
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVERAGE_STEPS } from "../src/components/depth-model.ts";
import { ENTRY, HIGH, LOW, MARGIN, priceTrace, quoteAt, tradeAt } from "../src/components/trade-demo.ts";

test("the opening trade uses $100 of margin at 50% YES and marks at 53%", () => {
  assert.equal(MARGIN, 100);
  assert.equal(ENTRY, 500);
  assert.equal(quoteAt(0), 530);
  assert.deepEqual(tradeAt(530, 3, "long"), { position: 300, whole: "+$18", fraction: ".00" });
  assert.deepEqual(tradeAt(530, 5, "short"), { position: 500, whole: "−$30", fraction: ".00" });
});

test("the same move multiplies gains and losses equally in opposite directions", () => {
  for (const level of LEVERAGE_STEPS) {
    for (const side of ["long", "short"]) {
      const claims = 200 * level;
      for (let tick = LOW; tick <= HIGH; tick++) {
        const { position, whole, fraction } = tradeAt(tick, level, side);
        const pricePnl = (tick - ENTRY) / 1000 * claims * (side === "long" ? 1 : -1);
        const sign = pricePnl > 0 ? "+" : pricePnl < 0 ? "−" : "";
        assert.equal(position, MARGIN * level);
        assert.equal(whole + fraction, sign + "$" + Math.abs(pricePnl).toFixed(2));
      }
    }
  }
});

test("entry is flat and sub-dollar losses keep their sign", () => {
  for (const side of ["long", "short"]) {
    assert.deepEqual(tradeAt(ENTRY, 5, side), { position: 500, whole: "$0", fraction: ".00" });
  }
  assert.deepEqual(tradeAt(501, 1, "short"), { position: 100, whole: "−$0", fraction: ".20" });
});

test("the replay moves through gains and losses and its trace ends on the selected price", () => {
  const prices = Array.from({ length: 500 }, (_, i) => quoteAt(i / 4));
  assert.ok(prices.every(price => Number.isInteger(price) && price >= LOW && price <= HIGH));
  assert.ok(Math.min(...prices) < ENTRY && Math.max(...prices) > ENTRY);
  for (const time of [0, .9, 42, 177.2]) {
    for (const price of [LOW, ENTRY, HIGH, quoteAt(time)]) {
      const { path, end } = priceTrace(time, price);
      assert.ok(path.endsWith("L393 " + end));
      assert.doesNotMatch(path, /NaN|Infinity/);
      assert.equal(Math.sign(145 - end), Math.sign(price - ENTRY));
    }
  }
});

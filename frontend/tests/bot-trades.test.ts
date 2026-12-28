import assert from "node:assert/strict";
import { test } from "node:test";
import { isBotTrade, withoutBots } from "../src/lib/bot-trades";

const bots = new Set(["BOT"]), trade = (taker: string, maker: string, lots: string) => ({ taker, maker, lots });

test("volume leaves out trades with a bot on either side", () => {
  const all = [trade("ann", "maker", "5"), trade("BOT", "maker", "100"), trade("bob", "BOT", "7"), trade("bob", "ann", "2")];
  assert.deepEqual(withoutBots(all, bots).map((t) => t.lots), ["5", "2"]);
  assert.deepEqual(all.map((t) => isBotTrade(t, bots)), [false, true, true, false]);
});

test("without bots nothing is left out", () => {
  assert.equal(withoutBots([trade("ann", "maker", "5")], new Set()).length, 1);
});

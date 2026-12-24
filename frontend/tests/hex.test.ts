import assert from "node:assert/strict";
import { test } from "node:test";
import { formatUnits, hexToString, stringToHex } from "../src/lib/hex";

test("claim text uses UTF-8, including empty claims and literal hex-looking text", () => {
  assert.equal(stringToHex(""), "0x");
  assert.equal(hexToString("0x"), "");
  assert.equal(stringToHex("0xé🚀"), "0x3078c3a9f09f9a80");
  assert.equal(hexToString("0x3078C3A9F09F9A80"), "0xé🚀");
  assert.throws(() => hexToString("0xzz"));
});

test("unit formatting keeps all significant digits and trims only fractional zeros", () => {
  assert.equal(formatUnits(0n, 7), "0");
  assert.equal(formatUnits(-1n, 7), "-0.0000001");
  assert.equal(formatUnits(123400000n, 7), "12.34");
  assert.equal(formatUnits(-120n, 0), "-120");
  assert.equal(formatUnits(90071992547409930000001n, 7), "9007199254740993.0000001");
});

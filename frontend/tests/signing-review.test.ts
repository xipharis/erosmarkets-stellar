// The confirmation popup's words. Amounts are worked out by hand from the units: 1 USDC = 1,000,000 vault atoms = 10,000,000
// token units, 1 claim = 1,000 lots = 1,000,000 token units, 1 XLM = 10,000,000 stroops.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Address, Contract, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { axisCancel, axisTrade, type AxisPair } from "@eros/stellar-clients/axis";
import { USDC, USDC_CONTRACT } from "@eros/stellar-clients/network";
import { Asset } from "@stellar/stellar-sdk";
import { axisContract, contracts, markets } from "../src/config/deployment";
import { contract } from "../src/lib/stellar/contracts";
import { fromHex } from "../src/lib/stellar/read-shape";
import { review } from "../src/lib/stellar/signing-review";

const owner = Keypair.random().publicKey(), m = markets.find((x) => x.stellar.slug === "btc-50k-jan22")!, market_id = fromHex(m.engine);
const seal = (op: xdr.Operation, source = owner, fee = "1660000") => new TransactionBuilder(new Account(source, "7"), { fee, networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(0).build().toXDR();
const words = (op: xdr.Operation) => { const r = review(seal(op), owner); return { action: r.action, ...Object.fromEntries(r.details) } as Record<string, string>; };
/** Encoded with the contract's own published interface, so a wrong argument order in the popup shows up here. */
const ours = (name: keyof typeof contracts, fn: string, args: Record<string, unknown>) => {
  const { spec } = contract(name) as unknown as { spec: { funcArgsToScVals(n: string, a: object): xdr.ScVal[] } };
  return words(new Contract(contracts[name].address).call(fn, ...spec.funcArgsToScVals(fn, args)));
};
const has = (got: Record<string, string>, want: Record<string, string>) => assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]])), want);

test("an order says side, size, price and market", () => {
  const order = { kind: 1, is_buy: true, reduce_only: false, tick: 540, size: 12_500n, max_fills: 8, expiry_ledger: 0 };
  const long = ours("trade", "place_order", { owner, market_id, order });
  has(long, { action: "Place an order", Market: m.short, Side: "Long YES", Size: "12.500 claims", "YES price": "0.540 or lower", "Order type": "Immediate or cancel", "Network fee": "up to 0.17 XLM" });
  assert.match(long.Contract, /trade/);
  has(ours("trade", "place_order", { owner, market_id, order: { ...order, is_buy: false, kind: 0, reduce_only: true } }), { Side: "Short YES", "YES price": "0.540 or higher", "Order type": "Limit, reduce only" });
  has(ours("trade", "cancel", { owner, market_id, order_id: 41 }), { action: "Cancel an order", Order: "41" });
});

test("money that moves is shown in full", () => {
  has(ours("vault", "deposit", { owner, atoms: 25_000_000n }), { action: "Deposit collateral", Amount: "25.00 USDC" });
  has(ours("vault", "withdraw", { owner, atoms: 1_234_567n }), { action: "Withdraw to your wallet", Amount: "1.234567 USDC" });
  has(ours("account", "allocate", { owner, market_id, atoms: 7_500_000n }), { action: "Fund the market", Amount: "7.50 USDC", Market: m.short });
  has(ours("account", "release", { owner, market_id, atoms: 7_500_000n }), { Amount: "7.50 USDC", Market: m.short });
  has(ours("native", "split", { market_id, owner, receiver: owner, atoms: 3_000_000n }), { "You pay": "3.00 USDC", "You receive": "3.000 claims each of YES and NO" });
  has(ours("native", "merge", { market_id, owner, receiver: owner, atoms: 3_000_000n }), { "You give": "3.000 claims each of YES and NO", "You receive": "3.00 USDC" });
  has(ours("native", "redeem", { market_id, owner, receiver: owner, yes_atoms: 2_000_000n, no_atoms: 500_000n }), { YES: "2.000 claims", NO: "0.500 claims" });
  has(ours("oracle", "propose_permissionless", { market_id, proposer: owner, outcome: 2, uri: new Uint8Array([1]), evidence_hash: new Uint8Array(32) }), { action: "Propose an outcome", Outcome: "NO" });
});

test("AXIS trades name the token, and the allowance they give", () => {
  const pair: AxisPair = { axis: axisContract, side: "yes", outcome: m.stellar.yes, complement: m.stellar.no, collateral: USDC_CONTRACT, scale: 10n, scheduledT: 2_000n, resolved: false };
  const t = { trader: owner, lots: 20_000n, tick: 517, now: 1_000n, approveUntil: 99 };
  has(words(axisTrade(pair, { ...t, buy: true, kind: "ioc", orders: [5n] }).operation), { action: "Buy YES", Market: m.short, Size: "20.000 claims", Price: "0.517 or lower", "Order type": "Immediate or cancel", "AXIS may move up to": "10.34 USDC", Contract: "AXIS exchange" });
  has(words(axisTrade({ ...pair, side: "no", outcome: m.stellar.no, complement: m.stellar.yes }, { ...t, buy: false, kind: "limit", nonce: 3n, reservedSpend: 1_000_000n }).operation),
    { action: "Sell NO", Price: "0.517 or higher", "Order type": "Limit", "AXIS may move up to": "21.000 claims of NO" });
  assert.equal(words(axisCancel(axisContract, owner, [1n, 2n]).operation).action, "Cancel 2 orders");
  // Revoking or raising an allowance is not a cancellation.
  const approval = nativeToScVal({ amount: 5n, asset: USDC_CONTRACT, live_until: 9 }, { type: { amount: ["symbol", "i128"], asset: ["symbol", "address"], live_until: ["symbol", "u32"] } });
  assert.equal(words(new Contract(axisContract).call("update", Address.fromString(owner).toScVal(), xdr.ScVal.scvVec([]), xdr.ScVal.scvVec([approval]))).action, "Change AXIS orders or allowances");
});

test("buying test USDC shows both sides, and the fee account's steps are not the user's fee", () => {
  const buy = new TransactionBuilder(new Account(owner, "7"), { fee: "1000", networkPassphrase: Networks.TESTNET }).addOperation(Operation.changeTrust({ asset: USDC }))
    .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "2040.1234567", destination: owner, destAsset: USDC, destAmount: "1000", path: [] })).setTimeout(0).build().toXDR();
  const r = review(buy, owner);
  has({ action: r.action, ...Object.fromEntries(r.details) }, { action: "Get test USDC", "You receive": "1,000 USDC", "You pay at most": "2,040.13 XLM", "Network fee": "up to 0.01 XLM" });
  const passkeyAccount = StrKey.encodeContract(new Uint8Array(32).fill(1));
  const move = new Contract(USDC_CONTRACT).call("transfer", Address.fromString(owner).toScVal(), Address.fromString(passkeyAccount).toScVal(), nativeToScVal(10_000_000_000n, { type: "i128" }));
  has(Object.fromEntries([["action", review(seal(move), passkeyAccount).action], ...review(seal(move), passkeyAccount).details]), { action: "Deliver USDC", Amount: "1,000.00 USDC", "Network fee": "paid for you" });
});

test("an unknown action or contract is named plainly, never hidden", () => {
  const strange = StrKey.encodeContract(new Uint8Array(32).fill(9));
  has(words(new Contract(strange).call("deposit_all")), { action: "Deposit all", Contract: strange });
  assert.deepEqual(Object.keys(words(new Contract(strange).call("trade"))).includes("Size"), false);
  assert.equal(words(Operation.payment({ destination: owner, asset: Asset.native(), amount: "5" })).action, "Payment");
});

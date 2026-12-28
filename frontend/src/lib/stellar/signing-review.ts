// What a transaction would do, in words, for the confirmation popup. It is read from the transaction itself and not from
// the screen that asked for it, so what the user confirms is what gets signed.
import { Address, FeeBumpTransaction, TransactionBuilder, scValToNative, type Transaction } from "@stellar/stellar-sdk";
import { axisContract, contracts, deployment, markets } from "@/config/deployment";
import { ORACLE_OUTCOME } from "../enums";
import { atomsToUsdc, lotsToClaims, shortAddr, tickToPrice } from "../units";
import { NETWORK_PASSPHRASE } from "./network";
import { invocation, needsOwner } from "./passkey/auth-entries";

export type Review = {
  action: string;
  details: [label: string, value: string][];
  /** The device asks for the passkey after this. */
  passkey: boolean;
};

const ACTIONS: Record<string, string> = {
  deposit: "Deposit collateral", withdraw: "Withdraw to your wallet", allocate: "Fund the market", allocate_reserve: "Add to the market's reserve", release: "Release collateral from the market",
  claim: "Claim settlement", place_order: "Place an order", cancel: "Cancel an order", cancel_all: "Cancel all orders in the market", split: "Mint YES + NO", merge: "Redeem YES + NO pairs",
  redeem: "Redeem YES/NO tokens", withdraw_keeper: "Collect keeper earnings", liquidate: "Liquidate an account", propose_permissionless: "Propose an outcome", dispute: "Dispute an outcome",
};
const ORDER_KINDS = ["Limit", "Immediate or cancel", "Post only"];
const AXIS_BUY = 2, AXIS_LIMIT = 1, UNITS_PER_ATOM = 10n, UNITS_PER_LOT = 1000n, STROOPS_PER_CENT = 100_000n;
/** A tick of 0.001 USDC in the price AXIS stores: collateral units per share unit, times 1e18. */
const AXIS_PRICE_PER_TICK = 10n ** 16n;

const usdc = (atoms: bigint) => `${atomsToUsdc(atoms, atoms % 10_000n ? 6 : 2)} ${deployment.risk.collateralSymbol}`;
const claims = (lots: bigint) => `${lotsToClaims(lots)} claims`;
/** Rounded up: a fee shown as a limit must not be lower than the real one. */
const xlm = (stroops: bigint) => { const cents = (stroops + STROOPS_PER_CENT - 1n) / STROOPS_PER_CENT; return `${(cents / 100n).toLocaleString("en-US")}.${(cents % 100n).toString().padStart(2, "0")} XLM`; };
const price = (tick: number, buy: boolean) => `${tickToPrice(tick)} or ${buy ? "lower" : "higher"}`;
const hex = (v: unknown) => v instanceof Uint8Array ? `0x${Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("")}` : undefined;
const inWords = (name: string) => { const s = name.replaceAll("_", " "); return s[0].toUpperCase() + s.slice(1); };

const contractNames = new Map<string, string>([[axisContract, "AXIS exchange"], [deployment.risk.collateralToken, `${deployment.risk.collateralSymbol} token`],
  ...Object.entries(contracts).map(([name, c]): [string, string] => [c.address, `Eros ${name}`])]);
function token(address: string) {
  for (const m of markets) if (m.stellar.yes === address || m.stellar.no === address) return { market: m.short, name: m.stellar.yes === address ? "YES" : "NO" };
  return { market: undefined, name: shortAddr(address) };
}

type Order = { kind: number; is_buy: boolean; reduce_only: boolean; tick: number; size: bigint };
function described(target: string, fn: string, args: unknown[]): Pick<Review, "action" | "details"> {
  const details: Review["details"] = [], n = (i: number) => args[i] as bigint;
  const of = (address: string, ...names: string[]) => target === address && names.includes(fn);
  let action = ACTIONS[fn] ?? inWords(fn);
  if (of(axisContract, "trade")) {
    const [side, kind, , amount, selling, buying, limit, , , , approval] = args as [number, number, string, bigint, string, string, bigint, unknown, bigint, bigint, { amount: bigint } | null];
    const buy = side === AXIS_BUY, t = token(buy ? buying : selling);
    if (t.market) details.push(["Market", t.market]);
    details.push(["Size", claims(amount / UNITS_PER_LOT)], ["Price", price(Number(limit / AXIS_PRICE_PER_TICK), buy)], ["Order type", kind === AXIS_LIMIT ? "Limit" : "Immediate or cancel"]);
    if (approval) details.push(["AXIS may move up to", buy ? usdc((approval.amount + UNITS_PER_ATOM - 1n) / UNITS_PER_ATOM) : `${claims((approval.amount + UNITS_PER_LOT - 1n) / UNITS_PER_LOT)} of ${t.name}`]);
    return { action: `${buy ? "Buy" : "Sell"} ${t.name}`, details };
  }
  if (of(axisContract, "update")) {
    const changes = args[1] as { amount: bigint }[], approvals = args[2] as unknown[];
    if (changes.length && !approvals.length && changes.every((c) => c.amount === 0n)) action = changes.length === 1 ? "Cancel an order" : `Cancel ${changes.length} orders`;
    else action = "Change AXIS orders or allowances";
    return { action, details };
  }
  if (of(deployment.risk.collateralToken, "transfer")) return { action: `Deliver ${deployment.risk.collateralSymbol}`, details: [["Amount", usdc(n(2) / UNITS_PER_ATOM)], ["To", shortAddr(String(args[1]))]] };

  const market = args.map(hex).flatMap((id) => markets.filter((m) => m.engine === id))[0];
  if (market) details.push(["Market", market.short]);
  if (of(contracts.trade.address, "place_order")) {
    const o = args[2] as Order;
    details.push(["Side", o.is_buy ? "Long YES" : "Short YES"], ["Size", claims(o.size)], ["YES price", price(o.tick, o.is_buy)], ["Order type", `${ORDER_KINDS[o.kind] ?? o.kind}${o.reduce_only ? ", reduce only" : ""}`]);
  } else if (of(contracts.trade.address, "cancel")) details.push(["Order", String(args[2])]);
  else if (of(contracts.vault.address, "deposit", "withdraw")) details.push(["Amount", usdc(n(1))]);
  else if (of(contracts.account.address, "allocate", "allocate_reserve", "release")) details.push(["Amount", usdc(n(2))]);
  else if (of(contracts.native.address, "split")) details.push(["You pay", usdc(n(3))], ["You receive", `${claims(n(3) / UNITS_PER_LOT)} each of YES and NO`]);
  else if (of(contracts.native.address, "merge")) details.push(["You give", `${claims(n(3) / UNITS_PER_LOT)} each of YES and NO`], ["You receive", usdc(n(3))]);
  else if (of(contracts.native.address, "redeem")) details.push(["YES", claims(n(3) / UNITS_PER_LOT)], ["NO", claims(n(4) / UNITS_PER_LOT)]);
  else if (of(contracts.oracle.address, "propose_permissionless")) details.push(["Outcome", ORACLE_OUTCOME[Number(args[2])] ?? String(args[2])]);
  return { action, details };
}

function classic(ops: Transaction["operations"]): Pick<Review, "action" | "details"> {
  const buy = ops.find((o) => o.type === "pathPaymentStrictReceive"), known = ops.every((o) => o.type === "changeTrust" || o === buy);
  if (!buy || !known) return { action: ops.map((o) => inWords(o.type.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`))).join(", "), details: [] };
  const [whole, part = ""] = buy.sendMax.split("."), code = (a: { getCode(): string; isNative(): boolean }) => a.isNative() ? "XLM" : a.getCode();
  const most = code(buy.sendAsset) === "XLM" ? xlm(BigInt(whole) * 10_000_000n + BigInt(part.padEnd(7, "0"))) : `${buy.sendMax} ${code(buy.sendAsset)}`;
  return { action: `Get test ${code(buy.destAsset)}`, details: [["You receive", `${Number(buy.destAmount).toLocaleString("en-US")} ${code(buy.destAsset)}`], ["You pay at most", most]] };
}

export function review(xdr: string, owner: string): Review {
  const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE);
  if (tx instanceof FeeBumpTransaction) throw new Error("This wallet does not sign for another transaction's fee.");
  return reviewOf(tx, owner);
}
function reviewOf(tx: Transaction, owner: string): Review {
  const f = invocation(tx)?.func, call = f?.type === "hostFunctionTypeInvokeContract" ? f.invokeContract : undefined;
  const target = call && Address.fromScAddress(call.contractAddress).toString();
  const { action, details } = call ? described(target!, String(call.functionName), call.args.map((a) => scValToNative(a) as unknown)) : classic(tx.operations);
  return { action, passkey: needsOwner(tx), details: [...details,
    ...(target ? [["Contract", contractNames.get(target) ?? target] as [string, string]] : []),
    ["Account", shortAddr(owner)],
    // A passkey account's fee is measured again once it has signed, so only who pays is certain here.
    ["Network fee", tx.source === owner ? `up to ${xlm(BigInt(tx.fee))}` : "paid for you"]] };
}

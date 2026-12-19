import type { EngineEvent } from "@eros/stellar-clients/events";
import { CANCEL_REASON, REJECT } from "../enums";
import { lotsToClaims } from "../units";

export type OrderSummary = { summary: string; tone: "bid" | "ask" | "neutral" };

/** An accepted order call can still fill nothing: what happened is in its events, not in its return value. */
export function summarizeOrder(events: readonly unknown[]): OrderSummary {
  const all = events as EngineEvent[], of = (name: string) => all.filter((e) => e.name === name).map((e) => e.args);
  const [rejected] = of("OrderRejected"), [placed] = of("OrderPlaced"), pruned = of("OrderCancelled"), fills = of("Fill");
  if (rejected) return { summary: `Rejected: ${REJECT[Number(rejected.reason)] || "order not admitted"}`, tone: "ask" };
  const filled = fills.reduce((s, f) => s + BigInt(f.size as bigint), 0n), value = fills.reduce((s, f) => s + BigInt(f.size as bigint) * BigInt(f.tick as number), 0n);
  const parts: string[] = [];
  if (filled > 0n) parts.push(`Filled ${lotsToClaims(filled)} claims at avg 0.${(value / filled).toString().padStart(3, "0")}`);
  if (placed) parts.push(`resting ${lotsToClaims(BigInt(placed.size as bigint))} claims (order ${placed.id})`);
  if (pruned.length) parts.push(`${pruned.length} maker${pruned.length > 1 ? "s" : ""} removed (${CANCEL_REASON[Number(pruned[0].reason)] ?? "pruned"})`);
  if (!parts.length) parts.push("No fill and nothing rested (IOC remainder dropped or step limit reached)");
  return { summary: parts.join("; "), tone: filled > 0n || placed ? "bid" : "neutral" };
}

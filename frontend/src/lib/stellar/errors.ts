import { ContractError } from "@eros/stellar-clients/contracts";

/** What the contracts' own error names mean for the person who sees them. */
const MESSAGES: Record<string, string> = {
  BadState: "The market cannot process this action in its current state. It may be running its hourly update. Refresh and try again.",
  NotLive: "Trading in this market has ended.", TradingClosed: "Trading in this market has ended.",
  Unauthorized: "The contract does not allow this action for the selected wallet.",
  BadUnits: "The contract rejected the amount or input values. Check them before retrying.",
  Coverage: "The market does not have enough reserve coverage for this action. Refresh the market status and review the amount.",
  Rejected: "The contract's risk checks did not approve this action. Refresh your balances and review the amount.",
  Stale: "The market state changed or is no longer current. Refresh and review the action again.",
  StaleSnapshot: "The market state changed while this was being prepared. Try again.",
  TransferFailed: "The USDC transfer failed. Check your balance and that this account can hold USDC.",
  Locked: "This money is locked by the market's rules right now.",
  UnknownTrader: "This account has no collateral in the market yet. Add collateral first.",
  PostOnlyCrosses: "A Post only order must rest in the book, but this price would trade immediately. Choose Limit or IOC to trade now, or a price that does not cross the best opposite order.",
  BookFull: "The order book is full. Try a price closer to the market, or an IOC order.",
  BadExpiry: "The order would expire before it could be placed. Try again.",
  NotOwner: "That order is not this account's, or it is already gone.", NoMarket: "This market does not exist on the network.",
  IssuanceClosed: "New YES and NO tokens can no longer be created for this market.", CapExceeded: "This market has reached its limit of YES and NO tokens.",
  InsufficientBalance: "Not enough tokens for this action.", NotResolved: "The outcome is not final yet.", Resolved: "This market is already resolved.",
  NotDisputable: "The dispute window has closed, or this outcome is already disputed.", WrongState: "The resolution moved on since this page was read. Refresh to see the next step.",
  TooEarly: "It is too early for this step.", OutcomeNotAllowed: "This outcome was already rejected for this market.",
};
export class NotSent extends Error {}

export function revertMessage(e: unknown): string {
  if (e instanceof ContractError) return MESSAGES[e.code] ?? (/^[A-Z][A-Za-z]+$/.test(e.code) ? `The contract refused this action (${e.code}).` : `The network refused this action: ${e.code}`);
  const text = e instanceof Error ? e.message : String(e);
  if (/balance is not sufficient|resulting balance is not within the allowed range/i.test(text)) return MESSAGES.InsufficientBalance;
  return text;
}

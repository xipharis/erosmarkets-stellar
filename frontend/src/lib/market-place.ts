import { ORACLE_OUTCOME } from "./enums.ts";

/** Where a market is listed: open markets on the board, ended ones under Closed markets until their result is final, and
 * resolved ones on the Resolution page. */
export type Place = "open" | "closed" | "resolved";
/** The oracle's record of one market, or undefined while it is unread. */
export type OracleRecord = { state: number; outcome: number } | undefined;

const HALTED = 3, FINAL = 10; // ORACLE_STATE: from 3 on trading has ended, 10 is final

export function placeOf(archived: boolean | undefined, record: OracleRecord): Place {
  if (record?.state === FINAL) return "resolved";
  return archived || (record && record.state >= HALTED) ? "closed" : "open";
}

export function resultLabel(record: OracleRecord): string {
  if (!record) return "Status unavailable";
  if (record.state === FINAL) return `Resolved: ${ORACLE_OUTCOME[record.outcome]}`;
  return record.state >= HALTED ? "Awaiting result" : "Not ended yet";
}

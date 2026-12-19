import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

// Accounts and contracts use StrKeys. Market IDs and hashes use prefixed hex.
export type Address = string;
export type Hex = `0x${string}`;
export type Hash = Hex;

export const stringToHex = (text: string): Hex => `0x${bytesToHex(new TextEncoder().encode(text))}`;

export function hexToString(value: Hex): string {
  const digits = value.slice(2);
  return new TextDecoder().decode(hexToBytes(digits.length % 2 ? "0" + digits : digits));
}

export function formatUnits(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString();
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return (value < 0n ? "-" : "") + digits.slice(0, -decimals) + (fraction ? "." + fraction : "");
}

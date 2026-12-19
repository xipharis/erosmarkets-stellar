import type { Hex } from "./hex";

export type Point = { t: number; v: number; block: bigint; valid?: boolean };
export type Trade = { t: number; tick: number; size: bigint; block: bigint; tx: Hex };
export type LiveSeries = { index: Point[]; perp: Point[]; trades: Trade[]; since?: bigint; cursor?: bigint; cursorHash?: Hex; error?: string };

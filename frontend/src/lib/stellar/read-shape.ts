// Contract views arrive with the names and bytes of the Rust structs. The screens use camelCase names and 0x hex, so
// convert once here. Names are derived, never mapped by hand, and the types follow the same rule: a renamed field
// fails to compile.
type Camel<S extends string> = S extends `${infer A}_${infer B}` ? `${A}${Capitalize<Camel<B>>}` : S;
export type Shaped<T> = T extends Uint8Array ? `0x${string}`
  : T extends readonly (infer U)[] ? Shaped<U>[]
  : T extends object ? { [K in keyof T as K extends string ? Camel<K> : K]: Shaped<T[K]> } : T;

const camel = (s: string) => s.replace(/_(.)/g, (_, c: string) => c.toUpperCase());
export const toHex = (b: ArrayLike<number>) => `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}` as `0x${string}`;

export function shape<T>(v: T): Shaped<T> {
  if (v instanceof Uint8Array) return toHex(v) as Shaped<T>;
  if (Array.isArray(v)) return v.map(shape) as Shaped<T>;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [camel(k), shape(x)])) as Shaped<T>;
  return v as Shaped<T>;
}
export function fromHex(id: string): Uint8Array {
  if (!/^0x[0-9a-f]{64}$/i.test(id)) throw new Error("Invalid market id.");
  return Uint8Array.from(id.slice(2).match(/../g)!, (h) => parseInt(h, 16));
}

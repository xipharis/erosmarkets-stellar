#!/usr/bin/env python3
"""Generate the engine contracts' mirrors of the eros-risk events, errors and views.

- Events: `encode(event, out)` writes one event as its variant tag (u8, declaration order, with
  `eros_book::BookEvent` flattened in) and its fields little-endian. A 256-bit integer is one
  length byte and that many bytes: its shortest little-endian form, two's complement when signed
  (zero has length 0). The same schema is
  written to `clients/src/engine-events.json` for the TypeScript decoder.
- Errors: every engine, book and math error name becomes a variant of the contract error
  `EngineError`, so a failing call reports the specification's error name.
- Views: a `#[contracttype]` mirror of each view struct.

    python3 stellar/scripts/gen_engine_bindings.py          # write
    python3 stellar/scripts/gen_engine_bindings.py --check  # fail if a committed file is stale
"""

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
C = ROOT / "crates"
OUT = ROOT / "crates/eros-shell/src/generated.rs"
OUT_JSON = ROOT / "clients/src/engine-events.json"

# Errors raised by the contract layer itself. Codes are stable: append only.
CONTRACT_ERRORS = [
    ("Unauthorized", 1), ("InvalidDependency", 2), ("InvalidListing", 3), ("MarketExists", 4),
    ("ListingHashMismatch", 5), ("UnknownMarket", 6), ("AddressConflict", 7), ("BadToken", 8),
    ("BadArgument", 9), ("InvalidBounds", 10), ("StaleSnapshot", 11), ("InvalidProgress", 12),
    ("EventsTooLarge", 13),
]
FIRST_ENGINE_CODE = 100

VIEW_STRUCTS = [
    ("eros-math/src/admission.rs", "eros_math::admission::OrderSums", "OrderSums"),
    ("eros-math/src/lifecycle.rs", "eros_math::lifecycle::GraceState", "GraceState"),
    ("eros-math/src/pricing.rs", "eros_math::pricing::Twap", "Twap"),
    ("eros-risk/src/previews.rs", "eros_risk::previews::PreviewIdentity", "PreviewIdentity"),
    ("eros-risk/src/previews.rs", "eros_risk::previews::OrderPreview", "OrderPreview"),
    ("eros-risk/src/previews.rs", "eros_risk::previews::AccountPreview", "AccountPreview"),
    ("eros-risk/src/views.rs", "eros_risk::views::AccountRiskView", "AccountRiskView"),
    ("eros-risk/src/views.rs", "eros_risk::views::MarketRiskView", "MarketRiskView"),
    ("eros-risk/src/settlement.rs", "eros_risk::settlement::SettlementView", "SettlementView"),
    ("eros-risk/src/sampler.rs", "eros_risk::sampler::DepthQuote", "DepthQuote"),
]
VIEW_ENUMS = {
    "Stage", "PricingMode", "AccountingState", "Status", "Mode", "AdmissionMode", "RejectCode",
    "ClearingPhase", "FinalOutcome", "Admission",
}
INT_LE = {"u8", "u16", "u32", "u64", "u128", "i128", "U256", "I256"}


def read(p):
    return (C / p).read_text()


def strip_comments(s):
    return re.sub(r"//[^\n]*", "", s)


def parse_enum(src, name):
    body = strip_comments(src)
    m = re.search(r"pub enum %s\s*\{" % re.escape(name), body)
    if not m:
        raise SystemExit(f"enum {name} not found")
    i = j = m.end()
    depth = 1
    while depth:
        depth += {"{": 1, "}": -1}.get(body[j], 0)
        j += 1
    out = []
    for vm in re.finditer(r"(\w+)\s*(\{([^}]*)\}|\(((?:[^()]|\([^)]*\))*)\))?\s*,", body[i : j - 1]):
        fields = [
            (a, b.strip())
            for a, b in re.findall(r"(\w+)\s*:\s*([^,]+?)\s*(?:,|$)", (vm.group(3) or "").strip())
        ]
        out.append((vm.group(1), fields, vm.group(4)))
    return out


def math_src():
    for p in (C / "eros-math/src").glob("**/*.rs"):
        s = p.read_text()
        if "pub enum MathError" in s:
            return s
    raise SystemExit("MathError not found")


def events():
    flat = []
    for name, fields, tup in parse_enum(read("eros-risk/src/event.rs"), "Event"):
        if tup is not None:
            for n, f, _ in parse_enum(read("eros-book/src/types.rs"), "BookEvent"):
                flat.append(("BookEvent", n, f))
        else:
            flat.append(("Event", name, fields))
    names = [n for _, n, _ in flat]
    assert len(names) == len(set(names)) and len(names) < 256
    return flat


def put(f, t):
    if t in ("U256", "I256"):
        return f"put_int(o, &{f}.to_le_bytes(), {str(t == 'I256').lower()});"
    if t in INT_LE:
        return f"put(o, &{f}.to_le_bytes());"
    if t in ("Addr", "[u8; 32]"):
        return f"put(o, {f});"
    if t == "bool":
        return f"put(o, &[u8::from(*{f})]);"
    if t in ("CancelReason", "RejectCode"):
        return f"put(o, &[*{f} as u8]);"
    raise SystemExit(f"event field type the generator cannot encode: {t}")


def gen_events(w):
    flat = events()
    w("// One call per field keeps the encoder a tenth of its inlined size.")
    w("#[inline(never)]")
    w("fn put(o: &mut Vec<u8>, b: &[u8]) { o.extend_from_slice(b); }")
    w("")
    w("/// A 256-bit integer in its shortest form, so a full sweep's events fit one transaction.")
    w("#[inline(never)]")
    w("fn put_int(o: &mut Vec<u8>, b: &[u8; 32], signed: bool) {")
    w("    let neg = signed && b[31] >= 0x80;")
    w("    let fill = if neg { 0xff } else { 0 };")
    w("    let end = |i: usize| i.saturating_add(1);")
    w("    let mut n = b.iter().rposition(|x| *x != fill).map_or(0, end);")
    w("    // A signed value keeps one byte more when the last one would read as the other sign.")
    w("    let top = b[..n].last().is_some_and(|x| *x >= 0x80);")
    w("    if signed && top != neg { n = end(n); }")
    w("    o.push(n as u8);")
    w("    o.extend_from_slice(&b[..n]);")
    w("}")
    w("")
    w("/// Append one event: its tag, then its fields little-endian. Inlined where an event is raised,")
    w("/// so a contract contains only the arms of the events it can raise.")
    w("#[inline(always)]")
    w("pub fn encode(e: &Event, o: &mut Vec<u8>) {")
    w("    match e {")
    for tag, (src, n, fields) in enumerate(flat):
        pat = f"{src}::{n}" + (" { " + ", ".join(f for f, _ in fields) + " }" if fields else "")
        if src == "BookEvent":
            pat = f"Event::Book({pat})"
        w(f"        {pat} => {{ put(o, &[{tag}]); {' '.join(put(f, t) for f, t in fields)} }}")
    w("    }")
    w("}")
    w("")


def gen_errors(w):
    risk = parse_enum(read("eros-risk/src/error.rs"), "RiskError")
    book = parse_enum(read("eros-book/src/types.rs"), "BookError<E>")
    math = parse_enum(math_src(), "MathError")
    codes = dict(CONTRACT_ERRORS)
    nxt = FIRST_ENGINE_CODE
    order = [n for n, _, _ in risk if n not in ("Book", "Math")]
    order += [n for n, _, _ in book if n not in ("Risk", "Overflow")]
    order += [n for n, _, _ in math if n not in ("Overflow", "DivisionByZero")]
    for n in order:
        if n not in codes:
            codes[n] = nxt
            nxt += 1
    w("/// The contract's own errors, then every engine, book and math error name.")
    w("#[contracterror]")
    w("#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]")
    w("#[repr(u32)]")
    w("pub enum EngineError {")
    for n, c in sorted(codes.items(), key=lambda x: x[1]):
        w(f"    {n} = {c},")
    w("}")
    w("")

    def arm(ty, n, tup, to):
        w(f"        {ty}::{n}{'(_)' if tup is not None else ''} => EngineError::{to},")

    w("impl From<RiskError> for EngineError {")
    w("    fn from(e: RiskError) -> Self {")
    w("        match e {")
    w("            RiskError::Book(b) => book(b),")
    w("            RiskError::Math(m) => math(m),")
    for n, _, tup in risk:
        if n not in ("Book", "Math"):
            arm("RiskError", n, tup, n)
    w("        }")
    w("    }")
    w("}")
    w("fn book(e: BookError<()>) -> EngineError {")
    w("    match e {")
    for n, _, tup in book:
        arm("BookError", n, tup, {"Overflow": "Arith", "Risk": "BadState"}.get(n, n))
    w("    }")
    w("}")
    w("fn math(e: MathError) -> EngineError {")
    w("    match e {")
    for n, _, tup in math:
        arm("MathError", n, tup, "Arith" if n in ("Overflow", "DivisionByZero") else n)
    w("    }")
    w("}")
    w("")


def parse_struct(src, name):
    m = re.search(r"pub struct %s\s*\{([^}]*)\}" % re.escape(name), strip_comments(src))
    assert m, name
    return [(f, t.strip()) for f, t in re.findall(r"pub (\w+)\s*:\s*([^,]+),", m.group(1))]


def gen_views(o):
    w = o.append
    names = set()

    def ty(t):
        if t in ("u32", "u64", "u128", "i128", "bool"):
            return t
        if t in ("u8", "u16") or t in VIEW_ENUMS:
            return "u32"
        if t == "[u8; 32]":
            return "BytesN<32>"
        if t in ("U256", "I256"):
            return f"soroban_sdk::{t}"
        if t in names:
            return t
        raise SystemExit(f"view field type the generator cannot map: {t}")

    def conv(f, t):
        if t in ("u32", "u64", "u128", "i128", "bool"):
            return f"v.{f}"
        if t in ("u8", "u16"):
            return f"u32::from(v.{f})"
        if t in VIEW_ENUMS:
            return f"v.{f} as u32"
        if t == "[u8; 32]":
            return f"BytesN::from_array(env, &v.{f})"
        if t == "U256":
            return f"u256(env, v.{f})"
        if t == "I256":
            return f"i256(env, v.{f})"
        return f"{t}::of(env, &v.{f})"

    for path, rust, name in VIEW_STRUCTS:
        fields = parse_struct(read(path), name)
        assert all(len(f) <= 30 for f, _ in fields), name
        w(f"/// `{rust}`; enums are their numeric codes.")
        w("#[contracttype]")
        w("#[derive(Clone, Debug, PartialEq, Eq)]")
        w(f"pub struct {name} {{")
        for f, t in fields:
            w(f"    pub {f}: {ty(t)},")
        w("}")
        w(f"impl {name} {{")
        body = [f"            {f}: {conv(f, t)}," for f, t in fields]
        env = "env" if any("env" in b for b in body) else "_env"
        w(f"    pub fn of({env}: &Env, v: &{rust}) -> Self {{")
        w("        Self {")
        o.extend(body)
        w("        }")
        w("    }")
        w("}")
        w("")
        names.add(name)


def generate():
    o = []
    w = o.append
    w("//! GENERATED by stellar/scripts/gen_engine_bindings.py. Do not edit.")
    w("#![allow(clippy::all, clippy::pedantic)]")
    w("")
    w("use alloc::vec::Vec;")
    w("use crate::convert::{i256, u256};")
    w("use eros_book::{BookError, BookEvent};")
    w("use eros_math::MathError;")
    w("use eros_risk::{Event, RiskError};")
    w("use soroban_sdk::{contracterror, contracttype, BytesN, Env};")
    w("")
    gen_events(w)
    gen_errors(w)
    gen_views(o)
    return subprocess.run(
        ["rustfmt", "--edition", "2021", "--emit", "stdout", "--quiet"],
        input="\n".join(o) + "\n", capture_output=True, text=True, check=True,
    ).stdout


def main():
    schema = [{"name": n, "fields": [list(x) for x in f]} for _, n, f in events()]
    want = {OUT: generate(), OUT_JSON: json.dumps(schema, indent=1) + "\n"}
    if "--check" in sys.argv:
        for p, t in want.items():
            if not p.exists() or p.read_text() != t:
                sys.exit(f"{p.relative_to(ROOT)} is stale: run stellar/scripts/gen_engine_bindings.py")
        print("engine bindings up to date")
        return
    for p, t in want.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(t)
        print(f"wrote {p.relative_to(ROOT)}")


if __name__ == "__main__":
    main()

# Eros Markets on Stellar

Read `README.md`, then `docs/DELTAS.md`. Operating steps are in `docs/RUNBOOK.md`.

## Limits set by the owner
- **Stellar testnet only. Mainnet is not authorized.**
- Ask the owner before choosing a real event to list or index. Rehearse with markets marked `dummy`.
- Commit and push only when the owner asks. Never force-push or rewrite pushed history. Commit identity and dates are set only as the owner instructs for each commit; do not write such instructions into repository files.
- A change of who is trusted needs the owner's approval in `docs/DELTAS.md`.

## Source of truth
1. `docs/spec/risk_spec.md`. Read sections 1 to 5 and 10 before any economic code.
2. `docs/spec/book_interface.md`, `docs/spec/oracle_interface.md`, `docs/counterpart-contracts.md`.
3. `docs/DELTAS.md`. Economics never change; every forced difference is listed.
4. `reference/` (exact fractions) for every expected value.

## Math and units
- Q = one USDC atom × 1e18; 1 lot = 0.001 claim; ticks 1..999 = tick/1000; `PAYOFF_Q_PER_LOT = 1000·Q`; E0 = c, E1 = c + 1000Q·n.
- No floating point. Checked arithmetic with explicit floor and ceil helpers.
- Requirements, hazards, k and adverse probabilities round up. Usable assets and payouts round down. A domain failure returns `fullBackingRequired`.
- Never divide by position size or equity. x = 0 gives zero margin. Keep 256-bit widths.

## Contracts
- Deny by default: `require_auth`, pinned modules, bounded loops with cursors. Every contract stays under 131,072 bytes and every call under the network limits.
- Never type an address or key by hand; read them from `stellar/deployments/`. Keys never enter the repository.

## Tests and honesty
- Tests exercise workflows and orderings. Expected values come from `reference/`, hand arithmetic or the specification, never from the code under test.
- A failing test stays failing until the code is fixed. Never weaken a test.
- Never invent addresses, results or calibration. A check that could not run is `unverified`; a mock-only pass is not a live pass.
- `frontend/AGENTS.md`: this Next.js version differs from older ones.

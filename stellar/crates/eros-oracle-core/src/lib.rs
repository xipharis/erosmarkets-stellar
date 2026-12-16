//! Pure listing, feed, claim, timing and bond rules. The caller supplies time and
//! keccak256 so tests can exercise the same validation codes without a ledger.
#![no_std]

extern crate alloc;

pub mod abi;
pub mod bond;
pub mod claim;
pub mod feedspec;
pub mod host;
pub mod registry;
pub mod types;

/// keccak256 over the concatenation of `parts` (the syscall on-chain).
pub type Keccak = fn(&[&[u8]]) -> [u8; 32];

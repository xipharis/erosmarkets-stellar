//! On-chain price-time CLOB.
//!
//! 999 ticks (0.001..0.999) per side, a bitmap for best-price lookup, FIFO levels, and a
//! fixed-capacity order slab with a free list and per-slot generations (public id = gen << 24 |
//! slot). The book drives Risk & Clearing only through [`BookRiskHooks`], with the same call order
//! as `IBookRiskHooks`: one action and one taker permit per order, one `try_matched_fill` per
//! examined maker, and an unrest only for lots that stop resting unfilled. The book never touches
//! accounts and risk never touches the book.
//!
//! - Expiry is a ledger sequence number (`u64`, named `slot` here), checked against the caller's
//!   current ledger.
//! - The order slab has a fixed capacity (`orders.len()`); a full book is `BookFull`.
//! - Levels and orders are reached through [`Store`], so a contract can page them.
//!
//! On error the in-memory book may be partially updated. A failed transaction rolls back all writes.
#![cfg_attr(not(test), no_std)]

extern crate alloc;

mod book;
mod store;
mod types;

pub use book::Book;
pub use store::Store;
pub use types::*;

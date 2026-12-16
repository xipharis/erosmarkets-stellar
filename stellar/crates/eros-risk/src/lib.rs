//! Risk, accounting, pricing, liquidation and settlement over zero-copy storage.
//! Only the posting layer moves balances. Risk checks run before posting.
//!
//! An error can leave partial writes. Failed transactions roll back on-chain,
//! and tests restore a snapshot to enforce the same boundary.
#![cfg_attr(not(test), no_std)]

extern crate alloc;

pub mod accounting;
pub mod accrual;
pub mod admission;
pub mod bridge;
pub mod clearing;
pub mod collateral;
pub mod config;
pub mod context;
pub mod custody;
pub mod engine;
pub mod error;
pub mod event;
pub mod halt;
pub mod hooks;
pub mod host;
pub mod liquidation;
pub mod payout;
pub mod pod;
pub mod previews;
pub mod pricing;
pub mod reservations;
pub mod reserve_vault;
pub mod sampler;
pub mod settlement;
pub mod state;
pub mod views;

pub use engine::Engine;
pub use error::{RiskError, R};
pub use event::Event;
pub use host::Host;
pub use pod::Addr;
pub use state::{Market, TraderRow};

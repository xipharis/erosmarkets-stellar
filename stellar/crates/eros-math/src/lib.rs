//! Pure risk math kernel (CP02). No floats, checked arithmetic,
//! explicit directed rounding. Expected values come from the Python reference, never from this crate.
//!
//! | Rust module | Operations |
//! |---|---|
//! | `num` | Checked products, directed division, integer square root, modular multiplication |
//! | `types` | `MathTypes`, `RiskTypes` |
//! | `ledger` | `LedgerMath`, `CoverageMath`, `FeeMath`, `SettlementMath` |
//! | `funding` | `FundingMath`, `PremiumMath` |
//! | `margin` | `HazardMath`, `HorizonMath`, `MarginMath` |
//! | `pricing` | Pricing windows and carries selected by `PricingProfile` |
//! | `admission` | `OrderAdmissionMath` |
//! | `liquidation` | `LiquidationMath` |
//! | `lifecycle` | `LifecycleMath` |
#![cfg_attr(not(test), no_std)]

pub mod admission;
pub mod funding;
pub mod ledger;
pub mod lifecycle;
pub mod liquidation;
pub mod margin;
pub mod num;
pub mod pricing;
pub mod types;

pub use ethnum::{I256, U256};
pub use num::{MathError, Res};

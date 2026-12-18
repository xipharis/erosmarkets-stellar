//! eros-keeper: liquidation.
#![no_std]
#![allow(clippy::too_many_arguments)] // contract entry points mirror the specification's calls

extern crate alloc;

use eros_shell::generated::EngineError;
use eros_shell::types::LiquidationReport;
use eros_shell::{init_module, Call, Res};
use soroban_sdk::{contract, contractimpl, Address, BytesN, Env};

/// Makers one liquidation examines.
pub const MAX_LIQ_EXAMINATIONS: u32 = 3;

#[contract]
pub struct ErosKeeper;

#[contractimpl]
impl ErosKeeper {
    pub fn __constructor(env: Env, vault: Address) {
        init_module(&env, &vault);
    }

    /// The vault this module works on.
    pub fn vault(env: Env) -> Res<Address> {
        eros_shell::vault_of(&env)
    }

    /// Reduce or take over an unsafe account. `partner` (0 = none) is an opposite trader to pair
    /// with before the book. Fees accrue to `keeper`.
    pub fn liquidate(
        env: Env,
        keeper: Address,
        market_id: BytesN<32>,
        trader: u32,
        max_lots: u64,
        max_examinations: u32,
        partner: u32,
    ) -> Res<LiquidationReport> {
        let c = Call::by(&env, &keeper)?;
        let exams = u16::try_from(max_examinations)
            .ok()
            .filter(|_| max_examinations <= MAX_LIQ_EXAMINATIONS)
            .ok_or(EngineError::BadWorkBudget)?;
        let r = c.run_book(&market_id, |b, e| {
            e.liquidate(b, &c.key(), trader, max_lots, exams, partner)
        })?;
        Ok(LiquidationReport {
            result: r.result as u32,
            mode: r.mode as u32,
            takeover_predicate: u32::from(r.takeover_predicate),
            paired_lots: r.paired_lots,
            book_lots: r.book_lots,
        })
    }
}
